import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { blockingRulesFor, can, createOnboardingSchemas, normalizeDraft } from "@service-hub/shared";
import type { OnboardingForm } from "@service-hub/shared";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { requireAnyPermission, requirePermission, requireSignedIn } from "../rbac/guard.js";
import { announce } from "../notify/workflow.js";
import { dropUnusedPsp, mergeSecrets, withoutSecrets } from "../data/secrets.js";
import { loadRuleOverrides } from "../data/ruleOverrides.js";
import { applyProject, findOrCreateCustomer } from "../data/installations.js";
import { StaleVersionError, recordEvent, writeProject } from "../data/projectEvents.js";
import { accountManagerNames, canSeeProject, toPublicProject } from "../data/projectAccess.js";

/**
 * Statuses a PATCH may name. Sending back, rejecting, withdrawing and the rest
 * go through their own endpoints (routes/lifecycle.ts), which record why.
 */
const STATUSES = ["draft", "progress", "review", "approved", "sales-approval", "onboarded"] as const;

const SALES_ORDER_REQUIRED = "Enter the sales order number before releasing the project for deployment";

/**
 * Status moves and the one permission each needs. A status change not listed
 * here is refused for everyone but an administrator: `project:update` edits a
 * project's details, it does not let anyone skip the Sales or DevOps step.
 */
const TRANSITIONS: Record<string, { to: string; permission: "payment:confirm" | "project:deploy" | "project:approve"; message: string }[]> = {
  "sales-approval": [{ to: "approved", permission: "payment:confirm", message: "Only Sales may confirm sales delivery" }],
  review: [{ to: "approved", permission: "project:approve", message: "Only a reviewer may approve" }],
  approved: [{ to: "onboarded", permission: "project:deploy", message: "Only DevOps may complete deployment" }],
};

const updateProjectSchema = z.object({
  name: z.string().min(1).optional(),
  partner: z.string().optional(),
  pm: z.string().optional(),
  step: z.number().int().min(0).optional(),
  status: z.enum(STATUSES).optional(),
  salesOrderNumber: z.string().max(60).optional(),
  /** The version the caller was looking at; see writeProject. */
  version: z.number().int().positive().optional(),
});

function fieldErrorsFrom(issues: z.ZodError["issues"]) {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0]);
    if (key && !fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return fieldErrors;
}

export async function projectRoutes(app: FastifyInstance) {
  // ── Project portfolio ──────────────────────────────────────────────────
  app.get("/projects", { preHandler: requirePermission("project:read") }, async (request) => {
    let projects = await prisma.project.findMany({ orderBy: { id: "asc" } });

    // Filter projects by country for Partner and Customer roles
    const isPartnerOrCustomer = request.authUser?.roles?.some(r => r === "Partner" || r === "Customer");
    const userPartner = (request.authUser?.partner || "").toUpperCase();

    // Map partner to country code
    let userCountry = "";
    if (userPartner.includes("UK")) userCountry = "UK";
    else if (userPartner.includes("DE") || userPartner.includes("GERMANY")) userCountry = "DE";
    else if (userPartner.includes("FR") || userPartner.includes("FRANCE")) userCountry = "FR";
    else if (userPartner.includes("AT") || userPartner.includes("AUSTRIA")) userCountry = "AT";
    else if (userPartner.includes("CH") || userPartner.includes("SWITZERLAND")) userCountry = "CH";
    else if (userPartner.includes("NL") || userPartner.includes("NETHERLANDS") || userPartner.includes("HOLLAND")) userCountry = "NL";
    else if (userPartner.includes("BE") || userPartner.includes("BELGIUM")) userCountry = "BE";
    else if (userPartner.includes("ES") || userPartner.includes("SPAIN")) userCountry = "ES";
    else if (userPartner.includes("IT") || userPartner.includes("ITALY")) userCountry = "IT";
    else if (userPartner.includes("MEDWAY") || userPartner.includes("HOSPITAL")) userCountry = "UK";

    if (isPartnerOrCustomer && userCountry) {
      const matchCountry = (projectCountry: string) => {
        const pC = (projectCountry || "").toUpperCase();
        if (userCountry === "UK" && (pC === "UK" || pC === "GB" || pC.includes("UNITED KINGDOM"))) return true;
        if (userCountry === "DE" && (pC === "DE" || pC === "GERMANY" || pC === "DEUTSCHLAND")) return true;
        if (userCountry === "FR" && (pC === "FR" || pC === "FRANCE")) return true;
        if (userCountry === "AT" && pC === "AUSTRIA") return true;
        if (userCountry === "CH" && pC === "SWITZERLAND") return true;
        if (userCountry === "NL" && (pC === "NETHERLANDS" || pC === "HOLLAND")) return true;
        return pC.includes(userCountry) || userCountry.includes(pC);
      };
      // A partner's or customer's own submissions are always theirs to see,
      // whatever the country guess makes of their organisation's name.
      const customerId = request.authUser!.customerId;
      projects = projects.filter(p => matchCountry(p.country) || p.createdById === request.authUser!.id ||
        (customerId != null && p.customerId === customerId));
    }

    // Sort projects by country, then by name
    projects.sort((a, b) => {
      const cA = (a.country || "").toUpperCase();
      const cB = (b.country || "").toUpperCase();
      if (cA !== cB) return cA.localeCompare(cB);
      return a.name.localeCompare(b.name);
    });

    const managers = await accountManagerNames();
    return { projects: projects.map((p) => toPublicProject(p, request.authUser!, managers)) };
  });

  app.get<{ Params: { id: string } }>(
    "/projects/:id",
    { preHandler: requirePermission("project:read") },
    async (request, reply) => {
      const project = await prisma.project.findUnique({ where: { id: Number(request.params.id) } });
      // 404 rather than 403 for someone else's request, so ids can't be probed.
      if (!project || !canSeeProject(request.authUser!, project)) return reply.code(404).send({ message: "No such project" });
      return { project: toPublicProject(project, request.authUser!, await accountManagerNames()) };
    },
  );

  /**
   * The full configuration a project was submitted with, for the one-page
   * configuration view and its copy button. Credentials are stripped exactly
   * as they are from a draft.
   */
  app.get<{ Params: { id: string } }>(
    "/projects/:id/configuration",
    { preHandler: requirePermission("project:read") },
    async (request, reply) => {
      const project = await prisma.project.findUnique({ where: { id: Number(request.params.id) } });
      // 404 rather than 403 for someone else's project, so ids can't be probed.
      if (!project || !canSeeProject(request.authUser!, project)) {
        return reply.code(404).send({ message: "No such project" });
      }
      if (!project.data) {
        return { configuration: null, secretsOnFile: [], submittedAt: project.createdAt };
      }
      const { draft, secretsOnFile } = withoutSecrets(normalizeDraft(project.data as OnboardingForm));
      return { configuration: draft, secretsOnFile, submittedAt: project.createdAt };
    },
  );

  app.patch<{ Params: { id: string } }>(
    "/projects/:id",
    { preHandler: requireAnyPermission("project:update", "payment:confirm", "project:deploy") },
    async (request, reply) => {
      const parsed = updateProjectSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(422).send({ message: "Check the form", fieldErrors: fieldErrorsFrom(parsed.error.issues) });
      }
      const id = Number(request.params.id);
      const existing = await prisma.project.findUnique({ where: { id } });
      if (!existing) {
        return reply.code(404).send({ message: "No such project" });
      }

      const user = request.authUser!;
      const isAdmin = user.roles?.includes("Admin");
      const { status, salesOrderNumber, version, ...details } = parsed.data;

      if (!isAdmin) {
        if (!canSeeProject(user, existing)) {
          return reply.code(404).send({ message: "No such project" });
        }
        if (status !== undefined && status !== existing.status) {
          const move = TRANSITIONS[existing.status]?.find((t) => t.to === status);
          if (!move) {
            return reply.code(403).send({ message: `A project cannot move from ${existing.status} to ${status}` });
          }
          if (!can(user.permissions, move.permission)) {
            return reply.code(403).send({ message: move.message });
          }
        }
        if (Object.keys(details).length > 0 && !can(user.permissions, "project:update")) {
          return reply.code(403).send({ message: "You do not have permission to do that" });
        }
      }

      // The sales order number is Sales Administration's to enter or change,
      // and a project can't be Ready for deployment without one — whoever moves
      // it there, administrators included.
      let son = existing.salesOrderNumber;
      if (salesOrderNumber !== undefined && salesOrderNumber.trim() !== existing.salesOrderNumber) {
        if (!can(user.permissions, "payment:confirm")) {
          return reply.code(403).send({ message: "Only Sales Administration may set the sales order number" });
        }
        son = salesOrderNumber.trim();
        const broken = son ? blockingRulesFor("salesOrderNumber", await loadRuleOverrides()).find((rule) => !rule.check!(son)) : undefined;
        if (broken) {
          return reply.code(422).send({ message: "Check the sales order number", fieldErrors: { salesOrderNumber: broken.message } });
        }
      }
      // Checked on the way in and against clearing it afterwards, not on every
      // save: projects released before the number existed can still be deployed.
      const released = ["approved", "onboarded"];
      // A technical change request carries no sales order; everything else does.
      const releasing = status === "approved" && existing.status !== "approved" && existing.requiresSalesOrder;
      const clearing = !son && existing.salesOrderNumber !== "" && released.includes(status ?? existing.status);
      if (!son && (releasing || clearing)) {
        return reply.code(422).send({ message: SALES_ORDER_REQUIRED, fieldErrors: { salesOrderNumber: SALES_ORDER_REQUIRED } });
      }

      const data: Prisma.ProjectUpdateManyMutationInput = { ...details };
      if (status !== undefined) data.status = status;
      if (son !== existing.salesOrderNumber) data.salesOrderNumber = son;
      if (status === "onboarded" && existing.status !== "onboarded") data.onboardedAt = new Date();

      const moved = status !== undefined && status !== existing.status;
      const sonNote = son !== existing.salesOrderNumber ? (son ? `Sales order number ${son}` : "Sales order number cleared") : "";

      // Completing deployment writes the request to its installation in the
      // same transaction: the project never says onboarded while the
      // installation doesn't show it, or the other way round. The history
      // entry is written with it, for the same reason.
      let updated;
      try {
        updated = await prisma.$transaction(async (tx) => {
          await writeProject(tx, id, version, data);
          const row = await tx.project.findUniqueOrThrow({ where: { id } });
          if (row.status === "onboarded" && existing.status !== "onboarded") await applyProject(tx, row, user.id);
          if (moved || sonNote) {
            await recordEvent(tx, {
              projectId: id,
              kind: !moved ? "updated" : status === "onboarded" ? "deployed" : status === "approved" ? "confirmed" : "updated",
              actor: { id: user.id, name: user.name },
              fromStatus: moved ? existing.status : null,
              toStatus: moved ? status : null,
              message: sonNote,
            });
          }
          return tx.project.findUniqueOrThrow({ where: { id } });
        });
      } catch (error) {
        if (error instanceof StaleVersionError) return reply.code(409).send({ message: error.message });
        throw error;
      }
      if (updated.status !== existing.status) {
        if (updated.status === "approved") announce("ready-for-deployment", updated, user.id);
        if (updated.status === "onboarded") announce("onboarded", updated, user.id);
        if (updated.status === "sales-approval") announce("delivery-check", updated, user.id);
      }
      return { project: toPublicProject(updated, user, await accountManagerNames()) };
    },
  );

  /**
   * Submitting a draft.
   *
   * The schema runs here as well as in the wizard, and that repetition is the
   * point: a client can always be bypassed, so the boundary checks for itself.
   * A rejection comes back as a 422 with per-field messages, the shape `Field`
   * renders — so a server rejection and a client-side error share one slot.
   */
  app.post("/projects/submit", { preHandler: requirePermission("project:submit") }, async (request, reply) => {
    // The browser names each submission. A second request with the same key —
    // a double click, a retry after a dropped connection — gets the request
    // the first one created instead of a duplicate.
    const rawKey = request.headers["idempotency-key"];
    const submissionKey = typeof rawKey === "string" && /^[A-Za-z0-9-]{8,80}$/.test(rawKey) ? rawKey : null;
    if (submissionKey) {
      const earlier = await prisma.project.findUnique({ where: { submissionKey } });
      if (earlier) {
        if (earlier.createdById !== request.authUser!.id) return reply.code(409).send({ message: "That submission key is already in use" });
        return reply.code(200).send({ project: toPublicProject(earlier, request.authUser!, await accountManagerNames()) });
      }
    }

    // Validated against the rules as an administrator has them configured, so
    // switching a rule off on the admin screen actually stops the server
    // enforcing it.
    const overrides = await loadRuleOverrides();
    // Here, unlike in the browser, the stored credentials are at hand, so the
    // ones the sheets require are checked too.
    const schemas = createOnboardingSchemas(overrides, {
      requireSecrets: true,
      requireDeliveryCheck: can(request.authUser!.permissions, "project:delivery-check"),
    });
    // Credentials typed in an earlier session live only in the saved draft, so
    // fold them back in before checking — the form never had them to resend.
    const savedDraft = await prisma.onboardingDraft.findUnique({ where: { userId: request.authUser!.id } });
    const draft = mergeSecrets(
      normalizeDraft(request.body as OnboardingForm),
      normalizeDraft((savedDraft?.data as OnboardingForm | undefined) ?? {}),
    );
    const result = schemas.onboardingDraftSchema.safeParse(draft);
    if (!result.success) {
      return reply.code(422).send({
        message: "Check the form — some entries need attention",
        fieldErrors: schemas.toFormErrors(result.error),
      });
    }

    dropUnusedPsp(draft);

    const partner = request.authUser!.partner || (draft.opName ?? "—");
    const customerId = await findOrCreateCustomer(prisma, draft, partner, {
      id: request.authUser!.id, roles: request.authUser!.roles, customerId: request.authUser!.customerId ?? null,
    });
    const data: Prisma.ProjectCreateInput = {
      submissionKey,
      name: draft.opName ?? "Untitled onboarding",
      partner,
      customer: customerId ? { connect: { id: customerId } } : undefined,
      pm: request.authUser!.name,
      step: 6,
      total: 6,
      status: "sales-approval",
      psp: draft.psp ?? "",
      country: draft.country ?? "",
      product: draft.product ?? "smart-web-pay",
      // Known at submission if whoever filled in the Delivery Check had it;
      // Sales Administration confirms or enters it when releasing the project.
      salesOrderNumber: (draft.salesOrderNumber ?? "").trim(),
      data: draft as unknown as Prisma.InputJsonObject,
      createdById: request.authUser!.id,
    };
    let project;
    try {
      project = await prisma.$transaction(async (tx) => {
        const created = await tx.project.create({ data });
        await recordEvent(tx, {
          projectId: created.id, kind: "submitted", actor: { id: request.authUser!.id, name: request.authUser!.name },
          toStatus: created.status,
        });
        return created;
      });
    } catch (error) {
      // Two clicks that both got past the lookup above: the key is unique, so
      // the second insert fails and gets the first one's request.
      if (submissionKey && (error as { code?: string }).code === "P2002") {
        const earlier = await prisma.project.findUnique({ where: { submissionKey } });
        if (earlier) return reply.code(200).send({ project: toPublicProject(earlier, request.authUser!, await accountManagerNames()) });
      }
      throw error;
    }

    // Clear working draft after submission
    await prisma.onboardingDraft.deleteMany({ where: { userId: request.authUser!.id } });
    announce("delivery-check", project, request.authUser!.id);
    return reply.code(201).send({ project: toPublicProject(project, request.authUser!, await accountManagerNames()) });
  });

  /**
   * The signed-in person's working draft — what makes "Save Draft" real.
   *
   * Credentials on file are reported as a list of field names rather than values,
   * so the browser knows to render "stored" rather than an empty box. Loading
   * returns the draft as JSON so the client can seed the form; the form then
   * owns the edits and sends the whole thing back on Save.
   *
   * A project being edited is loaded over this same route: the caller passes
   * `?project=123`, the API copies that project's draft into the user's slot and
   * that opens the draft.
   */
  app.get("/draft", { preHandler: requireSignedIn }, async (request) => {
    const row = await prisma.onboardingDraft.findUnique({ where: { userId: request.authUser!.id } });
    if (!row) return { draft: null, secretsOnFile: [], updatedAt: null };

    const { draft, secretsOnFile } = withoutSecrets(normalizeDraft(row.data as OnboardingForm));
    return { draft, secretsOnFile, updatedAt: row.updatedAt };
  });

  app.put("/draft", { preHandler: requirePermission("project:update") }, async (request) => {
    const incoming = normalizeDraft((request.body ?? {}) as OnboardingForm);
    const existing = await prisma.onboardingDraft.findUnique({ where: { userId: request.authUser!.id } });
    const stored = normalizeDraft((existing?.data as OnboardingForm | undefined) ?? {});
    const merged = mergeSecrets(incoming, stored);

    // Prisma's Json input type can't express OnboardingForm's template-literal
    // keys, so the shape is asserted here; it is validated on submit, which is
    // where correctness actually matters.
    const data = merged as unknown as Prisma.InputJsonObject;
    const row = await prisma.onboardingDraft.upsert({
      where: { userId: request.authUser!.id },
      update: { data },
      create: { userId: request.authUser!.id, data },
    });

    const { draft: saved, secretsOnFile } = withoutSecrets(row.data as OnboardingForm);
    return { draft: saved, secretsOnFile, updatedAt: row.updatedAt };
  });

  app.delete("/draft", { preHandler: requireSignedIn }, async (request, reply) => {
    await prisma.onboardingDraft.deleteMany({ where: { userId: request.authUser!.id } });
    return reply.code(204).send();
  });
}
