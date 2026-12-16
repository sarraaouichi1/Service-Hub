import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db.js";
import { DEFAULT_PLATFORM_CONFIG } from "../data/seed-data.js";
import { audit } from "../data/audit.js";
import { valueChanges, type AuditTargetType } from "@service-hub/shared";
import type { Prisma } from "@prisma/client";
import { requirePermission } from "../rbac/guard.js";

const templateSchema = z.object({
  title: z.string().min(1, "A title is required"),
  country: z.string().min(1, "A country is required"),
  lang: z.string().min(1, "A language tag is required"),
  currency: z.string().min(1, "A currency is required"),
  vat: z.string().min(1, "A VAT rate is required"),
  psp: z.string().default(""),
  status: z.enum(["active", "draft"]).default("draft"),
});

const ruleUpdateSchema = z.object({
  active: z.boolean().optional(),
  severity: z.enum(["error", "warning"]).optional(),
});

const settingsSchema = z.object({
  platformName: z.string().min(1).optional(),
  supportEmail: z.string().pipe(z.email("Enter a valid email address")).optional(),
  defaultPM: z.string().optional(),
  notifyOnSubmit: z.boolean().optional(),
  notifyOnApprove: z.boolean().optional(),
  notifyOnReject: z.boolean().optional(),
  requireDualApproval: z.boolean().optional(),
  autoExportOnApprove: z.boolean().optional(),
  sessionTimeout: z.string().optional(),
  exportFormat: z.string().optional(),
});

function fieldErrorsFrom(issues: z.ZodError["issues"]) {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0]);
    if (key && !fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return fieldErrors;
}

const auditQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  area: z.string().regex(/^[a-z-]+$/).optional(),
  action: z.string().regex(/^[a-z-]+\.[a-z-]+$/).optional(),
  actor: z.string().max(100).optional(),
  role: z.string().max(40).optional(),
  project: z.coerce.number().int().positive().optional(),
  // Instants, not dates: the page sends the start and end of the days the
  // person picked in their own time zone, so "16 Dec" means their 16 Dec.
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(200),
});

/** A template's fields as the audit trail compares them. */
const TEMPLATE_FIELDS = (t: { title: string; country: string; lang: string; currency: string; vat: string; psp: string; status: string }) => ({
  title: t.title, country: t.country, lang: t.lang, currency: t.currency, vat: t.vat, psp: t.psp, status: t.status,
});

const pickKeys = (row: object | null, keys: string[]) =>
  Object.fromEntries(keys.map((k) => [k, row ? (row as Record<string, unknown>)[k] : undefined]));

export async function adminRoutes(app: FastifyInstance) {
  // ── Country templates ─────────────────────────────────────────────────
  app.get("/templates", { preHandler: requirePermission("template:read") }, async () => ({
    templates: await prisma.template.findMany({ orderBy: { id: "asc" } }),
  }));

  app.post("/templates", { preHandler: requirePermission("template:write") }, async (request, reply) => {
    const parsed = templateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(422).send({ message: "Check the form", fieldErrors: fieldErrorsFrom(parsed.error.issues) });
    }
    const template = await prisma.$transaction(async (tx) => {
      const created = await tx.template.create({ data: { ...parsed.data, projects: 0 } });
      await audit(tx, { actor: request.authUser!, ip: request.ip, action: "template.created", targetType: "template", targetId: created.id, targetName: created.title, changes: valueChanges({}, TEMPLATE_FIELDS(created)) });
      return created;
    });
    return reply.code(201).send({ template });
  });

  app.patch<{ Params: { id: string } }>(
    "/templates/:id",
    { preHandler: requirePermission("template:write") },
    async (request, reply) => {
      const parsed = templateSchema.partial().safeParse(request.body);
      if (!parsed.success) {
        return reply.code(422).send({ message: "Check the form", fieldErrors: fieldErrorsFrom(parsed.error.issues) });
      }
      const id = Number(request.params.id);
      const before = await prisma.template.findUnique({ where: { id } });
      if (!before) {
        return reply.code(404).send({ message: "No such template" });
      }
      const template = await prisma.$transaction(async (tx) => {
        const after = await tx.template.update({ where: { id }, data: parsed.data });
        const changes = valueChanges(TEMPLATE_FIELDS(before), TEMPLATE_FIELDS(after));
        if (changes.length) await audit(tx, { actor: request.authUser!, ip: request.ip, action: "template.updated", targetType: "template", targetId: id, targetName: after.title, changes });
        return after;
      });
      return { template };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/templates/:id",
    { preHandler: requirePermission("template:write") },
    async (request, reply) => {
      const id = Number(request.params.id);
      const before = await prisma.template.findUnique({ where: { id } });
      if (!before) {
        return reply.code(404).send({ message: "No such template" });
      }
      await prisma.$transaction(async (tx) => {
        await tx.template.delete({ where: { id } });
        await audit(tx, { actor: request.authUser!, ip: request.ip, action: "template.deleted", targetType: "template", targetId: id, targetName: before.title, changes: valueChanges(TEMPLATE_FIELDS(before), {}) });
      });
      return reply.code(204).send();
    },
  );

  // ── Validation rules ──────────────────────────────────────────────────
  // Only `active` and `severity` are editable. A rule's pattern and check live
  // in packages/shared, where both the wizard and this table read them; letting
  // an admin retype a pattern here would put the two back out of step.
  app.get("/rules", { preHandler: requirePermission("rule:read") }, async () => ({
    rules: await prisma.rule.findMany({ orderBy: { id: "asc" } }),
  }));

  /**
   * Just the enforcement flags, for anyone signed in.
   *
   * The wizard needs these to validate against what an admin configured, and
   * everyone fills in the wizard — gating them behind `rule:read` would mean a
   * Sales or Customer account silently enforcing different rules from an
   * Admin's. Which rules are switched on is configuration, not a secret; the
   * full table, with its descriptions and categories, stays privileged.
   */
  app.get("/rules/enforcement", async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ message: "Not signed in" });
    const rules = await prisma.rule.findMany({
      select: { id: true, active: true, severity: true },
      orderBy: { id: "asc" },
    });
    return { rules };
  });

  app.patch<{ Params: { id: string } }>(
    "/rules/:id",
    { preHandler: requirePermission("rule:write") },
    async (request, reply) => {
      const parsed = ruleUpdateSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(422).send({ message: "Check the form", fieldErrors: fieldErrorsFrom(parsed.error.issues) });
      }
      const id = Number(request.params.id);
      const before = await prisma.rule.findUnique({ where: { id } });
      if (!before) {
        return reply.code(404).send({ message: "No such rule" });
      }
      const rule = await prisma.$transaction(async (tx) => {
        const after = await tx.rule.update({ where: { id }, data: parsed.data });
        const changes = valueChanges({ active: before.active, severity: before.severity }, { active: after.active, severity: after.severity }, { active: "Active", severity: "Severity" });
        if (changes.length) await audit(tx, { actor: request.authUser!, ip: request.ip, action: "rule.updated", targetType: "rule", targetId: id, targetName: before.field, changes });
        return after;
      });
      return { rule };
    },
  );

  // ── Platform settings ─────────────────────────────────────────────────
  app.get("/settings", { preHandler: requirePermission("settings:read") }, async () => {
    let settings = await prisma.platformSetting.findUnique({ where: { id: "platform" } });
    if (!settings) {
      settings = await prisma.platformSetting.upsert({
        where: { id: "platform" },
        update: {},
        create: { id: "platform", ...DEFAULT_PLATFORM_CONFIG },
      });
    }
    return { settings, config: settings };
  });

  app.patch("/settings", { preHandler: requirePermission("settings:write") }, async (request, reply) => {
    const parsed = settingsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(422).send({ message: "Check the form", fieldErrors: fieldErrorsFrom(parsed.error.issues) });
    }
    const before = await prisma.platformSetting.findUnique({ where: { id: "platform" } });
    const settings = await prisma.$transaction(async (tx) => {
      const after = await tx.platformSetting.update({ where: { id: "platform" }, data: parsed.data });
      const keys = Object.keys(parsed.data);
      const changes = valueChanges(pickKeys(before, keys), pickKeys(after, keys));
      if (changes.length) await audit(tx, { actor: request.authUser!, ip: request.ip, action: "settings.updated", targetType: "settings", targetId: "platform", targetName: "Platform settings", changes });
      return after;
    });
    return { settings, config: settings };
  });

  /**
   * The audit trail, newest first. Filters narrow it; `before` pages back from
   * an entry's id. Read-only: there is no route that changes or removes an entry.
   */
  app.get<{ Querystring: Record<string, string | undefined> }>("/audit-log", { preHandler: requirePermission("audit:read") }, async (request, reply) => {
    const parsed = auditQuerySchema.safeParse(request.query);
    if (!parsed.success) return reply.code(422).send({ message: "Check the filters", fieldErrors: fieldErrorsFrom(parsed.error.issues) });
    const q = parsed.data;
    const where: Prisma.AuditEntryWhereInput = { AND: [
      q.area ? { action: { startsWith: `${q.area}.` } } : {},
      q.action ? { action: q.action } : {},
      q.actor ? { actorId: q.actor } : {},
      q.role ? { actorRoles: { has: q.role } } : {},
      q.project ? { projectId: q.project } : {},
      q.from ? { createdAt: { gte: new Date(q.from) } } : {},
      q.to ? { createdAt: { lte: new Date(q.to) } } : {},
      q.before ? { id: { lt: q.before } } : {},
      q.q ? { OR: [
        { actorName: { contains: q.q, mode: "insensitive" } },
        { targetName: { contains: q.q, mode: "insensitive" } },
        { summary: { contains: q.q, mode: "insensitive" } },
      ] } : {},
    ] };
    const rows = await prisma.auditEntry.findMany({ where, orderBy: { id: "desc" }, take: q.limit + 1 });
    const more = rows.length > q.limit;
    // Entries outlive their requests: say which requests are still there, so
    // the page links only to those.
    const page = rows.slice(0, q.limit);
    const ids = [...new Set(page.map((r) => r.projectId).filter((id): id is number => id !== null))];
    const existing = new Set((await prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((p) => p.id));
    const entries = page.map((r) => ({
      ...r, targetType: r.targetType as AuditTargetType, createdAt: r.createdAt.toISOString(),
      projectExists: r.projectId !== null && existing.has(r.projectId),
    }));
    return { entries, more };
  });

  // ── Notifications ─────────────────────────────────────────────────────
  // Workflow notifications are addressed to one person; the seeded ones (no
  // userId) are for everyone. Nobody sees, or marks read, anyone else's.
  const mine = (userId: string) => ({ OR: [{ userId: null }, { userId }] });
  const newestFirst = [{ createdAt: "desc" as const }, { id: "desc" as const }];

  app.get("/notifications", async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ message: "Not signed in" });
    return { notifications: await prisma.notification.findMany({ where: mine(request.authUser.id), orderBy: newestFirst, take: 50 }) };
  });

  app.post<{ Params: { id: string } }>("/notifications/:id/read", async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ message: "Not signed in" });
    const id = Number(request.params.id);
    if (!(await prisma.notification.findFirst({ where: { id, ...mine(request.authUser.id) } }))) {
      return reply.code(404).send({ message: "No such notification" });
    }
    return { notification: await prisma.notification.update({ where: { id }, data: { read: true } }) };
  });

  app.post("/notifications/read-all", async (request, reply) => {
    if (!request.authUser) return reply.code(401).send({ message: "Not signed in" });
    await prisma.notification.updateMany({ where: mine(request.authUser.id), data: { read: true } });
    return { notifications: await prisma.notification.findMany({ where: mine(request.authUser.id), orderBy: newestFirst, take: 50 }) };
  });
}
