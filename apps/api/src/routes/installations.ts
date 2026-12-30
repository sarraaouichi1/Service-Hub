import type { FastifyInstance } from "fastify";
import { auditRequest } from "../data/audit.js";
import type { Prisma } from "@prisma/client";
import {
  OPEN_STATUSES, createOnboardingSchemas, describeChanges, describeWarnings, normalizeDraft, splitConfiguration,
  canSeeRequest, type AuthUser, configurationChanges, parseProducts } from "@service-hub/shared";
import { prisma } from "../db.js";
import { requirePermission } from "../rbac/guard.js";
import { productName } from "../data/reference.js";
import { installationForm, installationScope, loadInstallation, type InstallationGraph } from "../data/installations.js";
import { dropUnusedPsp, mergeSecrets } from "../data/secrets.js";
import { loadRuleOverrides } from "../data/ruleOverrides.js";
import { announce } from "../notify/workflow.js";
import { recordEvent } from "../data/projectEvents.js";
import { moveDraftAttachments } from "./attachments.js";
import { formBody } from "./drafts.js";

/** Statuses a change request is still open in: a second one would race it. */
const OPEN = [...OPEN_STATUSES];


/** An installation for the screen: everything but the credentials, which are reported as "on file". */
function toDetail(inst: InstallationGraph) {
  const pspSettings = (inst.pspSettings ?? {}) as { fields?: Record<string, string>; methods?: string[]; legacy?: Record<string, string> };
  const pspSecrets = (inst.pspSecrets ?? {}) as { fields?: Record<string, string>; legacy?: Record<string, string> };
  return {
    id: inst.id,
    name: inst.name,
    status: inst.status,
    customer: {
      id: inst.customer.id, name: inst.customer.name, operatorId: inst.customer.operatorId, country: inst.customer.country,
      partner: inst.customer.partner, email: inst.customer.email, phone: inst.customer.phone, address: inst.customer.address,
    },
    country: inst.country, lang: inst.lang, currency: inst.currency, vat: inst.vat, version: inst.version, domain: inst.domain,
    products: inst.products.map((p) => ({
      id: p.id, product: p.product, name: productName(p.product), status: p.status, salesOrderNumber: p.salesOrderNumber, purchaseNumber: p.purchaseNumber,
      contractValidUntil: p.contractValidUntil, activatedAt: p.activatedAt, removedAt: p.removedAt, projectId: p.projectId,
    })),
    cellComputers: inst.cellComputers.map(({ uiPassword, installationId: _i, ...c }) => {
      void _i;
      return { ...c, passwordOnFile: uiPassword.length > 0 };
    }),
    facilities: inst.facilities.map(({ cellComputer, installationId: _i, cellComputerId: _c, ...f }) => {
      void _i; void _c;
      return { ...f, cellComputer: cellComputer?.key ?? null };
    }),
    payment: inst.pspProvider || inst.pspSettings
      ? {
        provider: inst.pspProvider,
        methods: pspSettings.methods ?? [],
        fields: { ...(pspSettings.fields ?? {}), ...(pspSettings.legacy ?? {}) },
        credentialsOnFile: [...Object.keys(pspSecrets.fields ?? {}), ...Object.keys(pspSecrets.legacy ?? {})].filter((k) =>
          (pspSecrets.fields?.[k] ?? pspSecrets.legacy?.[k] ?? "") !== ""),
      }
      : null,
    createdAt: inst.createdAt,
    updatedAt: inst.updatedAt,
  };
}

/**
 * What is already on record for an operator ID, checked before a new
 * onboarding is submitted: live installations and requests under way. Each is
 * described only to someone who may see it; for the rest, just how many there
 * are — enough to say "check the ID or ask your Account Manager" without
 * telling one partner about another's customer.
 */
async function duplicatesFor(opId: string, user: AuthUser, excludeProject?: number) {
  const visible = installationScope(user);
  const live = await prisma.installation.findMany({
    where: { customer: { operatorId: opId } },
    select: { id: true },
  });
  const shown = live.length === 0 ? [] : await prisma.installation.findMany({
    where: { AND: [{ id: { in: live.map((l) => l.id) } }, visible] },
    include: {
      customer: { select: { name: true } },
      products: { where: { status: "active" }, select: { product: true } },
      _count: { select: { cellComputers: true, facilities: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  const requests = await prisma.project.findMany({
    where: {
      kind: "onboarding",
      status: { in: ["review", "sales-approval", "approved", "changes-requested"] },
      data: { path: ["opId"], equals: opId },
      ...(excludeProject ? { id: { not: excludeProject } } : {}),
    },
    select: { id: true, name: true, status: true, product: true, createdById: true, partner: true, customerId: true, country: true },
  });
  const seeRequest = (r: (typeof requests)[number]) => canSeeRequest(user, r);
  const shownRequests = requests.filter(seeRequest);
  return {
    installations: shown.map((i) => ({
      id: i.id, name: i.name, customer: i.customer.name, country: i.country,
      onboardedAt: i.createdAt, products: i.products.map((p) => p.product),
      cellComputers: i._count.cellComputers, facilities: i._count.facilities,
    })),
    otherInstallations: live.length - shown.length,
    // Products too: the same operator often onboards one product, then another.
    requests: shownRequests.map(({ id, name, status, product }) => ({ id, name, status, products: parseProducts(product) })),
    otherRequests: requests.length - shownRequests.length,
  };
}

export async function installationRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { opId?: string } }>("/onboarding/duplicates", { preHandler: requirePermission("project:submit") }, async (request) => {
    const opId = (request.query.opId ?? "").trim();
    // Only a well-formed operator ID is looked up: nothing to match otherwise.
    if (!/^\d{5}$/.test(opId)) return { installations: [], otherInstallations: 0, requests: [], otherRequests: 0 };
    return duplicatesFor(opId, request.authUser!);
  });

  const findVisible = async (id: number, request: { authUser?: AuthUser | null }) => {
    const visible = await prisma.installation.findFirst({ where: { id, ...installationScope(request.authUser!) }, select: { id: true } });
    return visible ? loadInstallation(id) : null;
  };

  /** The installations this person may see, with what each holds and whether a change is under way. */
  app.get("/installations", { preHandler: requirePermission("installation:read") }, async (request) => {
    const rows = await prisma.installation.findMany({
      where: installationScope(request.authUser!),
      include: {
        customer: { select: { id: true, name: true, partner: true, operatorId: true } },
        products: { where: { status: "active" }, select: { product: true } },
        _count: { select: { cellComputers: true, facilities: true } },
        projects: { where: { kind: "change", status: { in: OPEN } }, select: { id: true, status: true } },
        revisions: { orderBy: { appliedAt: "desc" }, take: 1, select: { appliedAt: true } },
      },
      orderBy: [{ name: "asc" }],
    });
    const managers = new Map((await prisma.accountManager.findMany()).map((am) => [am.partner, am.name]));
    return {
      installations: rows.map((r) => ({
        id: r.id, name: r.name, country: r.country, status: r.status,
        customer: r.customer, accountManager: managers.get(r.customer.partner) ?? "",
        products: r.products.map((p) => p.product),
        cellComputers: r._count.cellComputers, facilities: r._count.facilities,
        openChange: r.projects[0] ?? null,
        lastChangedAt: r.revisions[0]?.appliedAt ?? r.updatedAt,
      })),
    };
  });

  app.get<{ Params: { id: string } }>("/installations/:id", { preHandler: requirePermission("installation:read") }, async (request, reply) => {
    const inst = await findVisible(Number(request.params.id), request);
    if (!inst) return reply.code(404).send({ message: "No such installation, or it isn't one of yours" });
    const [requests, revisions, users, am] = await Promise.all([
      prisma.project.findMany({
        where: { installationId: inst.id }, orderBy: { id: "desc" },
        select: { id: true, kind: true, name: true, status: true, pm: true, changeSummary: true, salesOrderNumber: true, createdAt: true, onboardedAt: true },
      }),
      prisma.installationRevision.findMany({ where: { installationId: inst.id }, orderBy: { appliedAt: "desc" }, select: { id: true, appliedAt: true, summary: true, projectId: true, appliedById: true } }),
      request.authUser!.permissions.includes("customer:manage")
        ? prisma.user.findMany({ where: { customerId: inst.customerId }, select: { id: true, name: true, email: true, roles: true } })
        : Promise.resolve(null),
      prisma.accountManager.findUnique({ where: { partner: inst.customer.partner } }),
    ]);
    const appliers = new Map((await prisma.user.findMany({
      where: { id: { in: revisions.map((r) => r.appliedById).filter((x): x is string => Boolean(x)) } }, select: { id: true, name: true },
    })).map((u) => [u.id, u.name]));
    return {
      installation: {
        ...toDetail(inst),
        accountManager: am ? { name: am.name, email: am.email } : null,
        requests,
        history: revisions.map((r) => ({ ...r, appliedBy: r.appliedById ? appliers.get(r.appliedById) ?? null : null })),
        linkedUsers: users,
      },
    };
  });

  /** The installation as an onboarding form, credentials left out — what "Request a change" opens with. */
  app.get<{ Params: { id: string } }>("/installations/:id/configuration", { preHandler: requirePermission("installation:read") }, async (request, reply) => {
    const inst = await findVisible(Number(request.params.id), request);
    if (!inst) return reply.code(404).send({ message: "No such installation, or it isn't one of yours" });
    const { form, secretsOnFile } = installationForm(inst, { withSecrets: false });
    return { configuration: form, secretsOnFile };
  });

  /**
   * Asks for a change: the whole configuration as it should be. Credentials
   * left blank keep the ones on file. Every change goes straight to DevOps,
   * who applies it; the installation itself changes only then. Asking for one
   * is the project manager's, the partner's or the customer's
   * (`installation:change`), not DevOps'.
   */
  app.post<{ Params: { id: string } }>("/installations/:id/changes", { preHandler: requirePermission("installation:change") }, async (request, reply) => {
    const user = request.authUser!;
    const inst = await findVisible(Number(request.params.id), request);
    if (!inst) return reply.code(404).send({ message: "No such installation, or it isn't one of yours" });

    const open = await prisma.project.findFirst({ where: { installationId: inst.id, kind: "change", status: { in: OPEN } } });
    if (open) {
      return reply.code(409).send({ message: `A change to this installation is already in progress (request #${open.id}). It has to be completed before another one is requested.` });
    }

    const current = installationForm(inst, { withSecrets: true }).form;
    const body = formBody((request.body as { configuration?: unknown } | undefined)?.configuration, null);
    if (!body) return reply.code(400).send({ message: "Send the changed configuration as a JSON object of its fields." });
    // A change made from one of the person's drafts (the duplicate check):
    // its files come along, and the draft is done with.
    const rawDraft = (request.body as { draftId?: unknown } | undefined)?.draftId;
    const fromDraft = typeof rawDraft === "number"
      ? await prisma.draft.findFirst({ where: { id: rawDraft, userId: user.id }, select: { id: true } })
      : null;
    if (!body || typeof body !== "object") return reply.code(400).send({ message: "Send the configuration as it should be" });
    const proposed = mergeSecrets(normalizeDraft(body), current);

    const schemas = createOnboardingSchemas(await loadRuleOverrides(), { requireSecrets: true, requireDeliveryCheck: false });
    const result = schemas.onboardingDraftSchema.safeParse(proposed);
    if (!result.success) {
      return reply.code(422).send({ message: "Check the form — some entries need attention", fieldErrors: schemas.toFormErrors(result.error) });
    }
    dropUnusedPsp(proposed);

    const change = describeChanges(current, proposed, productName);
    if (change.lines.length === 0) {
      return reply.code(422).send({ message: "Nothing has changed yet — edit what should be different, then submit" });
    }

    const project = await prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          kind: "change",
          name: `${inst.name} — change`,
          partner: inst.customer.partner || user.partner || inst.customer.name,
          pm: user.name,
          step: 6,
          total: 6,
          status: "approved",
          requiresSalesOrder: false,
          psp: proposed.psp ?? "",
          country: splitConfiguration(proposed).installation.country,
          product: proposed.product ?? inst.products.map((p) => p.product).join(","),
          salesOrderNumber: (proposed.salesOrderNumber ?? "").trim(),
          data: proposed as unknown as Prisma.InputJsonObject,
          changeSummary: change.lines,
          createdById: user.id,
          customerId: inst.customerId,
          installationId: inst.id,
        },
      });
      await recordEvent(tx, {
        projectId: created.id, kind: "submitted", action: "request.change-requested", actor: user, toStatus: created.status,
        message: describeWarnings(schemas.draftWarnings(proposed)),
        // Against the installation as it is live.
        changes: configurationChanges(current, proposed, productName),
        ip: request.ip,
      });
      if (fromDraft) {
        await moveDraftAttachments(tx, fromDraft.id, created.id);
        await tx.draft.delete({ where: { id: fromDraft.id } });
      }
      return created;
    });
    await announce("ready-for-deployment", project, user.id, { actorName: user.name });
    return reply.code(201).send({
      request: { id: project.id, status: project.status, changeSummary: project.changeSummary, commercial: change.commercial },
    });
  });

  // ── Customer companies and their accounts ────────────────────────────────
  app.get("/customers", { preHandler: requirePermission("customer:manage") }, async () => {
    const customers = await prisma.customer.findMany({
      orderBy: { name: "asc" },
      include: { users: { select: { id: true, name: true, email: true } }, _count: { select: { installations: true } } },
    });
    return { customers };
  });

  /** Links an existing account to a customer company, by email. */
  app.post<{ Params: { id: string } }>("/customers/:id/users", { preHandler: requirePermission("customer:manage") }, async (request, reply) => {
    const email = String((request.body as { email?: unknown } | undefined)?.email ?? "").trim().toLowerCase();
    const customer = await prisma.customer.findUnique({ where: { id: Number(request.params.id) } });
    if (!customer) return reply.code(404).send({ message: "No such customer" });
    const user = email ? await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } }) : null;
    if (!user) return reply.code(422).send({ message: "No account with that email — invite the person first", fieldErrors: { email: "No account with that email" } });
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { customerId: customer.id } });
      await auditRequest(request, { action: "customer.user-linked", targetType: "customer", targetId: customer.id, targetName: customer.name, summary: `${user.name} <${user.email}>` }, tx);
    });
    return { user: { id: user.id, name: user.name, email: user.email } };
  });

  app.delete<{ Params: { id: string; userId: string } }>("/customers/:id/users/:userId", { preHandler: requirePermission("customer:manage") }, async (request, reply) => {
    const [customer, unlinked] = await Promise.all([
      prisma.customer.findUnique({ where: { id: Number(request.params.id) }, select: { id: true, name: true } }),
      prisma.user.findUnique({ where: { id: request.params.userId }, select: { name: true, email: true } }),
    ]);
    const count = await prisma.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({ where: { id: request.params.userId, customerId: Number(request.params.id) }, data: { customerId: null } });
      if (updated.count > 0) await auditRequest(request, { action: "customer.user-unlinked", targetType: "customer", targetId: request.params.id, targetName: customer?.name ?? "", summary: unlinked ? `${unlinked.name} <${unlinked.email}>` : request.params.userId }, tx);
      return updated.count;
    });
    if (count === 0) return reply.code(404).send({ message: "That account isn't linked to this customer" });
    return reply.code(204).send();
  });
}
