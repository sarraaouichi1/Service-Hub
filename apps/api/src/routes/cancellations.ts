import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  cancellationToday, holdsStep, formatDay, lastActiveDay, recordCancellationSchema, taskDue, withdrawCancellationSchema,
  type CancellationTask, type Permission,
} from "@service-hub/shared";
import { prisma } from "../db.js";
import { requirePermission } from "../rbac/guard.js";
import { installationScope } from "../data/installations.js";
import { auditRequest } from "../data/audit.js";
import { productName } from "../data/reference.js";
import {
  CANCELLATION_INCLUDE, CancellationMoved, announceInvoicingStopped, announceRecorded, confirmTask, loadCancellation, processCancellation, toView, withdraw,
} from "../data/cancellations.js";
import { track } from "../notify/delivery.js";

function fieldErrorsFrom(issues: { path: PropertyKey[]; message: string }[]) {
  const out: Record<string, string> = {};
  for (const i of issues) { const k = String(i.path[0] ?? ""); if (k && !out[k]) out[k] = i.message; }
  return out;
}

/** A cancellation, if its installation is one this person may see (shared/scope.ts). */
async function visible(request: FastifyRequest, id: number) {
  // A malformed id is simply not found (it used to reach Prisma and come back a 500).
  if (!Number.isInteger(id) || id <= 0) return null;
  const c = await loadCancellation(id);
  if (!c) return null;
  const ok = await prisma.installation.count({ where: { id: c.installationId, ...installationScope(request.authUser!) } });
  return ok ? c : null;
}

/** The two confirmations: DevOps' switch-off on the customer's system, the ISA team's end of invoicing. */
const TASKS: Record<CancellationTask, { path: string; permission: Permission; already: string; early: string }> = {
  "switch-off": { path: "deactivation-done", permission: "project:deploy", already: "The switch-off is already confirmed", early: "The switch-off is confirmed from the end date, once the hub has switched the products off" },
  invoicing: { path: "invoicing-stopped", permission: "payment:confirm", already: "Invoicing is already confirmed as stopped", early: "This cancellation is no longer open" },
};

export async function cancellationRoutes(app: FastifyInstance) {
  /** Every cancellation this person may see: `open` (scheduled or due) by default, `closed`, or `all`. */
  app.get<{ Querystring: { state?: string } }>("/cancellations", { preHandler: requirePermission("installation:read") }, async (request) => {
    const state = request.query.state ?? "open";
    const status = state === "all" ? undefined : state === "closed" ? { in: ["done", "withdrawn"] } : { in: ["scheduled", "due"] };
    const rows = await prisma.cancellation.findMany({
      where: { ...(status ? { status } : {}), installation: installationScope(request.authUser!) },
      include: CANCELLATION_INCLUDE, orderBy: [{ endsOn: "asc" }, { id: "asc" }],
    });
    return { cancellations: rows.map(toView), today: cancellationToday() };
  });

  app.get<{ Params: { id: string } }>("/installations/:id/cancellations", { preHandler: requirePermission("installation:read") }, async (request, reply) => {
    const id = Number(request.params.id);
    const ok = await prisma.installation.count({ where: { id, ...installationScope(request.authUser!) } });
    if (!ok) return reply.code(404).send({ message: "No such installation, or it isn't one of yours" });
    const rows = await prisma.cancellation.findMany({ where: { installationId: id }, include: CANCELLATION_INCLUDE, orderBy: { id: "desc" } });
    return { cancellations: rows.map(toView), today: cancellationToday() };
  });

  /** Records a customer's cancellation. A date already reached is switched off at once. */
  app.post<{ Params: { id: string } }>("/installations/:id/cancellations", { preHandler: requirePermission("installation:cancel") }, async (request, reply) => {
    const user = request.authUser!;
    const id = Number(request.params.id);
    const inst = await prisma.installation.findFirst({
      where: { id, ...installationScope(user) },
      include: { products: true, cancellations: { where: { status: { in: ["scheduled", "due"] } } } },
    });
    if (!inst) return reply.code(404).send({ message: "No such installation, or it isn't one of yours" });
    const parsed = recordCancellationSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(422).send({ message: "Check the cancellation", fieldErrors: fieldErrorsFrom(parsed.error.issues) });
    const { products, endsOn, reference, note } = parsed.data;

    const active = new Set(inst.products.filter((p) => p.status === "active").map((p) => p.product));
    const notActive = products.filter((p) => !active.has(p));
    if (notActive.length) {
      return reply.code(422).send({ message: `Not active on this installation: ${notActive.map(productName).join(", ")}`, fieldErrors: { products: "Choose products the installation has" } });
    }
    const taken = products.filter((p) => inst.cancellations.some((c) => c.products.includes(p)));
    if (taken.length) {
      return reply.code(409).send({ message: `Already cancelled: ${taken.map(productName).join(", ")}. Withdraw that cancellation first to change its date.`, fieldErrors: { products: "Already cancelled" } });
    }

    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.cancellation.create({
        data: { installationId: id, products: [...new Set(products)], endsOn, reference, note, recordedById: user.id, recordedByName: user.name },
      });
      await auditRequest(request, {
        action: "cancellation.recorded", targetType: "cancellation", targetId: row.id, targetName: `${row.products.map(productName).join(", ")} — ${inst.name}`,
        summary: `Active until ${formatDay(lastActiveDay(endsOn))}, off from ${formatDay(endsOn)}. Reference: ${reference}`,
      }, tx);
      return row;
    });
    // A date inside the notice period, or already reached, is acted on now,
    // before answering: the page and the sidebar refresh from this answer, so
    // they must already show the switch-off and what waits. Messages go after.
    await announceRecorded((await loadCancellation(created.id))!, user.id, track);
    await processCancellation(created.id, cancellationToday(), track);
    return reply.code(201).send({ cancellation: toView((await loadCancellation(created.id))!) });
  });

  /** The customer changed their mind, before the date. */
  app.post<{ Params: { id: string } }>("/cancellations/:id/withdraw", { preHandler: requirePermission("installation:cancel") }, async (request, reply) => {
    const c = await visible(request, Number(request.params.id));
    if (!c) return reply.code(404).send({ message: "No such cancellation" });
    if (c.status !== "scheduled") {
      return reply.code(409).send({ message: c.status === "withdrawn" ? "It is already withdrawn" : "The products are already switched off: request a change to add them again" });
    }
    const parsed = withdrawCancellationSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(422).send({ message: "Say why", fieldErrors: fieldErrorsFrom(parsed.error.issues) });
    try {
      await withdraw(c, parsed.data.reason, request.authUser!, request.ip);
    } catch (error) {
      if (error instanceof CancellationMoved) return reply.code(409).send({ message: error.message });
      throw error;
    }
    return { cancellation: toView((await loadCancellation(c.id))!) };
  });

  for (const [task, t] of Object.entries(TASKS) as [CancellationTask, (typeof TASKS)[CancellationTask]][]) {
    app.post<{ Params: { id: string } }>(`/cancellations/:id/${t.path}`, { preHandler: requirePermission(t.permission) }, async (request, reply) => {
      const c = await visible(request, Number(request.params.id));
      if (!c) return reply.code(404).send({ message: "No such cancellation" });
      const view = toView(c);
      const done = task === "switch-off" ? view.switchedOffAt : view.invoicingStoppedAt;
      if (done) return reply.code(409).send({ message: t.already });
      // Invoicing can be stopped as soon as it is recorded; the switch-off only once the hub has done its part.
      const allowed = task === "invoicing" ? (c.status === "scheduled" || c.status === "due") : taskDue(view, "switch-off");
      if (!allowed) return reply.code(409).send({ message: t.early });
      try {
        await confirmTask(c, task, request.authUser!, request.ip);
      } catch (error) {
        if (error instanceof CancellationMoved) return reply.code(409).send({ message: error.message });
        throw error;
      }
      if (task === "invoicing") await announceInvoicingStopped(c, request.authUser!, track);
      return { cancellation: toView((await loadCancellation(c.id))!) };
    });
  }

  /** What waits for this person: the sidebar's badge and the dashboard's banner. */
  app.get("/cancellations/waiting", { preHandler: requirePermission("installation:read") }, async (request) => {
    const user = request.authUser!;
    const rows = await prisma.cancellation.findMany({
      where: { status: { in: ["scheduled", "due"] }, installation: installationScope(user) },
      include: CANCELLATION_INCLUDE,
    });
    const views = rows.map(toView);
    // Counted for the team asked (holdsStep), as the bell's tasks are.
    const switchOff = holdsStep(user.roles, "project:deploy") ? views.filter((v) => taskDue(v, "switch-off")).length : 0;
    const invoicing = holdsStep(user.roles, "payment:confirm") ? views.filter((v) => taskDue(v, "invoicing")).length : 0;
    // `open` lets everyone who sees the sidebar item see that one is under way,
    // including whoever just recorded it, before any task is due.
    return { switchOff, invoicing, upcoming: views.filter((v) => v.status === "scheduled").length, open: views.length };
  });
}
