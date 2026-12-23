import type { FastifyInstance } from "fastify";
import type { Notification, Prisma } from "@prisma/client";
import {
  ACTIVITY_EXCLUDED_ACTIONS, ACTIVITY_GROUPS, ACTIVITY_SUMMARY_DAYS, ACTIVITY_SUMMARY_GROUPS, FOLLOWED_ACTIONS,
  NOTIFICATION_ARCHIVE_DAYS, activityGroupOf, activityQuerySchema, notificationMarkSchema, notificationQuerySchema,
  type ActivityEntry, type ActivitySummary, type AppNotification, type AuthUser, type AuditChange, type NotificationCounts, type NotificationType,
} from "@service-hub/shared";
import { prisma } from "../db.js";
import { requireSignedIn } from "../rbac/guard.js";
import { projectScope } from "../data/projectAccess.js";

/**
 * A person's own lists: their notifications and My activity. Both are scoped
 * to the caller and need no permission beyond being signed in — nobody reads
 * or marks anyone else's.
 */

const fieldErrorsFrom = (issues: { path: PropertyKey[]; message: string }[]) =>
  Object.fromEntries(issues.map((i) => [String(i.path[0] ?? "form"), i.message]));

const archiveCutoff = () => new Date(Date.now() - NOTIFICATION_ARCHIVE_DAYS * 86_400_000);

export function toAppNotification(n: Notification, cutoff = archiveCutoff()): AppNotification {
  return {
    id: n.id, type: n.type as NotificationType, category: n.category as AppNotification["category"], event: n.event,
    title: n.title, desc: n.desc, actorName: n.actorName, read: n.readAt !== null, readAt: n.readAt?.toISOString() ?? null,
    link: n.link, projectId: n.projectId, createdAt: n.createdAt.toISOString(),
    handledAt: n.handledAt?.toISOString() ?? null, handledBy: n.handledBy, archived: n.createdAt < cutoff,
  };
}

// Keep these in step with the list filters below (view "unread" / "action",
// the archive cutoff): the screens show "Refreshing…" while a tab's count says
// something is there and its list is empty, so a mismatch would spin for good.
/** Unread and open action-needed notifications in the inbox, the bell's total (unread + tasks) and the All tab's, for the badges. */
async function countsFor(userId: string): Promise<NotificationCounts> {
  const inbox = { userId, createdAt: { gte: archiveCutoff() } };
  const [unread, action, week, all] = await Promise.all([
    prisma.notification.count({ where: { ...inbox, readAt: null } }),
    prisma.notification.count({ where: { ...inbox, category: "action", handledAt: null } }),
    prisma.notification.count({ where: { userId, createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } } }),
    prisma.notification.count({ where: inbox }),
  ]);
  return { unread, action, week, all, bell: unread + action };
}

export async function inboxRoutes(app: FastifyInstance) {
  // ── Notifications ─────────────────────────────────────────────────────
  app.get<{ Querystring: Record<string, string | undefined> }>("/notifications", { preHandler: requireSignedIn }, async (request, reply) => {
    const parsed = notificationQuerySchema.safeParse(request.query);
    if (!parsed.success) return reply.code(422).send({ message: "Check the filters", fieldErrors: fieldErrorsFrom(parsed.error.issues) });
    const q = parsed.data;
    const userId = request.authUser!.id;
    const cutoff = archiveCutoff();
    // Newest first by time; `before` names the last one shown, and the page
    // carries on after it (by id among notifications sent at the same moment).
    const after = q.before ? await prisma.notification.findFirst({ where: { id: q.before, userId }, select: { id: true, createdAt: true } }) : null;
    if (q.before && !after) return reply.code(422).send({ message: "No such notification to page back from" });
    const where: Prisma.NotificationWhereInput = { AND: [
      { userId },
      q.view === "archived" ? { createdAt: { lt: cutoff } } : { createdAt: { gte: cutoff } },
      q.view === "unread" ? { readAt: null } : {},
      q.view === "action" ? { category: "action", handledAt: null } : {},
      q.view === "handled" ? { category: "action", handledAt: { not: null } } : {},
      q.category ? { category: q.category } : {},
      q.project ? { projectId: q.project } : {},
      q.from ? { createdAt: { gte: new Date(q.from) } } : {},
      q.to ? { createdAt: { lte: new Date(q.to) } } : {},
      after ? { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] } : {},
      q.q ? { OR: [
        { title: { contains: q.q, mode: "insensitive" } },
        { desc: { contains: q.q, mode: "insensitive" } },
        { actorName: { contains: q.q, mode: "insensitive" } },
      ] } : {},
    ] };
    const rows = await prisma.notification.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: q.limit + 1 });
    return {
      notifications: rows.slice(0, q.limit).map((n) => toAppNotification(n, cutoff)),
      more: rows.length > q.limit,
      counts: await countsFor(userId),
    };
  });

  app.post("/notifications/mark", { preHandler: requireSignedIn }, async (request, reply) => {
    const parsed = notificationMarkSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(422).send({ message: parsed.error.issues[0]?.message ?? "Check the request", fieldErrors: fieldErrorsFrom(parsed.error.issues) });
    const userId = request.authUser!.id;
    const { ids, all, read } = parsed.data;
    // Someone else's ids simply match nothing.
    const { count } = await prisma.notification.updateMany({
      where: { userId, ...(all ? {} : { id: { in: ids } }), readAt: read ? null : { not: null } },
      data: { readAt: read ? new Date() : null },
    });
    return { changed: count, counts: await countsFor(userId) };
  });

  // The bell's original endpoints, kept for scripts.
  app.post<{ Params: { id: string } }>("/notifications/:id/read", { preHandler: requireSignedIn }, async (request, reply) => {
    const id = Number(request.params.id);
    const own = await prisma.notification.findFirst({ where: { id, userId: request.authUser!.id } });
    if (!own) return reply.code(404).send({ message: "No such notification" });
    const notification = own.readAt ? own : await prisma.notification.update({ where: { id }, data: { readAt: new Date() } });
    return { notification: toAppNotification(notification) };
  });

  app.post("/notifications/read-all", { preHandler: requireSignedIn }, async (request) => {
    await prisma.notification.updateMany({ where: { userId: request.authUser!.id, readAt: null }, data: { readAt: new Date() } });
    return { counts: await countsFor(request.authUser!.id) };
  });

  // ── My activity ───────────────────────────────────────────────────────
  app.get<{ Querystring: Record<string, string | undefined> }>("/activity", { preHandler: requireSignedIn }, async (request, reply) => {
    const parsed = activityQuerySchema.safeParse(request.query);
    if (!parsed.success) return reply.code(422).send({ message: "Check the filters", fieldErrors: fieldErrorsFrom(parsed.error.issues) });
    const q = parsed.data;
    const me = request.authUser!.id;
    const followed = await followedRequests(request.authUser!);

    const mine: Prisma.AuditEntryWhereInput = { actorId: me };
    const others: Prisma.AuditEntryWhereInput = { projectId: { in: followed }, OR: [{ actorId: null }, { actorId: { not: me } }] };
    const scope = q.scope === "mine" ? mine : q.scope === "others" ? others : { OR: [mine, others] };
    const grouped = ACTIVITY_GROUPS.flatMap((g) => [...g.actions]);
    const group = q.group === "other"
      ? { action: { notIn: grouped } }
      : q.group ? { action: { in: [...(ACTIVITY_GROUPS.find((g) => g.id === q.group)?.actions ?? [])] } } : {};
    const where: Prisma.AuditEntryWhereInput = { AND: [
      scope, group,
      { action: { notIn: [...ACTIVITY_EXCLUDED_ACTIONS] } },
      q.from ? { createdAt: { gte: new Date(q.from) } } : {},
      q.to ? { createdAt: { lte: new Date(q.to) } } : {},
      q.before ? { id: { lt: q.before } } : {},
      q.q ? { OR: [
        { targetName: { contains: q.q, mode: "insensitive" } },
        { summary: { contains: q.q, mode: "insensitive" } },
        { actorName: { contains: q.q, mode: "insensitive" } },
      ] } : {},
    ] };
    const rows = await prisma.auditEntry.findMany({ where, orderBy: { id: "desc" }, take: q.limit + 1 });
    const page = rows.slice(0, q.limit);
    const ids = [...new Set(page.map((r) => r.projectId).filter((id): id is number => id !== null))];
    const existing = new Set((await prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((p) => p.id));
    // Never the address: someone else's is not mine to see, and my own sign-ins are under Security.
    const entries: ActivityEntry[] = page.map((r) => ({
      id: r.id, createdAt: r.createdAt.toISOString(), mine: r.actorId === me,
      actorName: r.actorName, actorRoles: r.actorRoles, action: r.action, group: activityGroupOf(r.action),
      targetType: r.targetType, targetName: r.targetName, summary: r.summary,
      changes: r.changes as unknown as AuditChange[], projectId: r.projectId,
      projectExists: r.projectId !== null && existing.has(r.projectId),
    }));

    // The summary ignores the filters: it is the last 30 days at a glance,
    // shown once, so older pages don't recount it.
    if (q.before) return { entries, more: rows.length > q.limit, summary: null };
    const since = new Date(Date.now() - ACTIVITY_SUMMARY_DAYS * 86_400_000);
    const summaryRows = await prisma.auditEntry.groupBy({
      by: ["action"], _count: { _all: true },
      where: { createdAt: { gte: since }, OR: [mine, others], action: { in: ACTIVITY_SUMMARY_GROUPS.flatMap((id) => [...(ACTIVITY_GROUPS.find((g) => g.id === id)?.actions ?? [])]) } },
    });
    const summary = Object.fromEntries(ACTIVITY_SUMMARY_GROUPS.map((id) => [id, 0])) as ActivitySummary;
    for (const row of summaryRows) {
      const id = activityGroupOf(row.action) as keyof ActivitySummary;
      if (id in summary) summary[id] += row._count._all;
    }
    return { entries, more: rows.length > q.limit, summary };
  });
}

/**
 * The requests someone follows: those they submitted, and those they released,
 * set up, sent back, rejected or took over — while they may still see them
 * (shared/scope.ts). Access is today's, not the one they acted with: someone
 * moved to another country, or from the ISA team to Partner, stops following
 * requests they may no longer read.
 */
async function followedRequests(user: AuthUser): Promise<number[]> {
  const [submitted, actedOn] = await Promise.all([
    prisma.project.findMany({ where: { createdById: user.id }, select: { id: true } }),
    prisma.auditEntry.findMany({ where: { actorId: user.id, action: { in: [...FOLLOWED_ACTIONS] }, projectId: { not: null } }, select: { projectId: true }, distinct: ["projectId"] }),
  ]);
  const stillVisible = actedOn.length === 0 ? [] : await prisma.project.findMany({
    where: { AND: [{ id: { in: actedOn.map((e) => e.projectId!) } }, projectScope(user)] }, select: { id: true },
  });
  return [...new Set([...submitted.map((p) => p.id), ...stillVisible.map((p) => p.id)])];
}
