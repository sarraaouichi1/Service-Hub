import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  blockingRulesFor, can, contractProblem, createOnboardingSchemas, describeWarnings, handoverSchema, needsHandover, normalizeDraft,
  configurationChanges, valueChanges,
} from "@service-hub/shared";
import type { OnboardingForm } from "@service-hub/shared";
import { productName } from "../data/reference.js";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { requireAnyPermission, requirePermission } from "../rbac/guard.js";
import { announce } from "../notify/workflow.js";
import { dropUnusedPsp, mergeSecrets, withoutSecrets } from "../data/secrets.js";
import { draftForSubmission } from "./drafts.js";
import { moveDraftAttachments } from "./attachments.js";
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
  "sales-approval": [{ to: "approved", permission: "payment:confirm", message: "Only the ISA team may release a request to DevOps" }],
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
  /** Sales confirms or enters it when releasing an onboarding, like the sales order. */
  contractDate: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date as YYYY-MM-DD")]).optional(),
  /** The version the caller was looking at; see writeProject. */
  version: z.number().int().positive().optional(),
  /** e-receipt: the credentials DevOps hands over when completing the deployment (handover.ts). */
  handover: z.record(z.string(), z.unknown()).optional(),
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
      const { status, salesOrderNumber, contractDate, version, handover: handoverInput, ...details } = parsed.data;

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
          return reply.code(403).send({ message: "Only the ISA team may set the sales order number" });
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

      // The contract date lives in the submitted configuration (it is part of the
      // Delivery Check). Sales checks it when releasing a new onboarding: a
      // customer's request arrives without one, since customers don't fill in
      // that step.
      const stored = (existing.data && typeof existing.data === "object" ? existing.data : null) as Record<string, unknown> | null;
      const storedContract = typeof stored?.contractDate === "string" ? stored.contractDate : "";
      let contract = storedContract;
      if (contractDate !== undefined && contractDate !== storedContract) {
        if (!can(user.permissions, "payment:confirm")) {
          return reply.code(403).send({ message: "Only the ISA team may confirm the contract date" });
        }
        if (!stored) return reply.code(422).send({ message: "This request has no configuration to hold a contract date" });
        contract = contractDate;
      }
      if (status === "approved" && existing.status !== "approved" && existing.kind === "onboarding" && stored) {
        const problem = contractProblem(contract);
        if (problem) return reply.code(422).send({ message: problem, fieldErrors: { contractDate: problem } });
      }

      // A new e-receipt onboarding goes live with its credentials handed over
      // (Confluence flow, steps 7–8), and only then: they are entered once, here.
      const completing = status === "onboarded" && existing.status !== "onboarded";
      let handover: { tenantName: string; clientId: string; clientSecret: string } | null = null;
      if (completing && needsHandover(existing)) {
        const checked = handoverSchema.safeParse(handoverInput ?? {});
        if (!checked.success) {
          return reply.code(422).send({
            message: "Hand over the e-receipt credentials to complete the deployment: tenant name, client ID and client secret",
            fieldErrors: fieldErrorsFrom(checked.error.issues),
          });
        }
        handover = checked.data;
      } else if (handoverInput !== undefined) {
        return reply.code(422).send({ message: "e-receipt credentials are handed over when completing an e-receipt deployment" });
      }

      const data: Prisma.ProjectUpdateManyMutationInput = { ...details };
      if (handover) data.handover = { ...handover, at: new Date().toISOString(), by: user.name };
      if (contract !== storedContract) data.data = { ...stored, contractDate: contract } as Prisma.InputJsonObject;
      if (status !== undefined) data.status = status;
      if (son !== existing.salesOrderNumber) data.salesOrderNumber = son;
      if (status === "onboarded" && existing.status !== "onboarded") data.onboardedAt = new Date();

      const moved = status !== undefined && status !== existing.status;
      const sonNote = [
        son !== existing.salesOrderNumber ? (son ? `Sales order number ${son}` : "Sales order number cleared") : "",
        contract !== storedContract ? `Contract valid until ${contract}` : "",
      ].filter(Boolean).join(" · ");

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
          const changes = [
            ...valueChanges(
              { ...pick(existing, Object.keys(details)), salesOrderNumber: existing.salesOrderNumber, contractDate: storedContract, status: existing.status },
              { ...pick(existing, Object.keys(details)), ...details, salesOrderNumber: son, contractDate: contract, status: row.status },
            ),
            // The secret is recorded as handed over, never with its value.
            ...(handover ? valueChanges({}, { tenantName: handover.tenantName, clientId: handover.clientId, clientSecret: handover.clientSecret }) : []),
          ];
          if (moved || changes.length > 0) {
            const deployed = moved && status === "onboarded";
            await recordEvent(tx, {
              projectId: id,
              kind: !moved ? "updated" : deployed ? "deployed" : status === "approved" ? "confirmed" : "updated",
              action: deployed && existing.kind === "change" ? "request.change-applied" : undefined,
              actor: user,
              fromStatus: moved ? existing.status : null,
              toStatus: moved ? status : null,
              // The changes say it field by field; the note is kept only where there are none.
              message: changes.length ? "" : sonNote,
              changes,
              ip: request.ip,
            });
          }
          return tx.project.findUniqueOrThrow({ where: { id } });
        });
      } catch (error) {
        if (error instanceof StaleVersionError) return reply.code(409).send({ message: error.message });
        throw error;
      }
      if (updated.status !== existing.status) {
        if (updated.status === "approved") announce("ready-for-deployment", updated, user.id, { actorName: user.name });
        if (updated.status === "onboarded") announce("onboarded", updated, user.id, { actorName: user.name });
        if (updated.status === "sales-approval") announce("delivery-check", updated, user.id, { actorName: user.name });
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
  app.post<{ Querystring: { draft?: string } }>("/projects/submit", { preHandler: requirePermission("project:submit") }, async (request, reply) => {
    // Which of the person's drafts this submits; without it, their latest.
    const draftId = request.query.draft !== undefined && /^\d+$/.test(request.query.draft) ? Number(request.query.draft) : null;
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
    const savedDraft = await draftForSubmission(request.authUser!.id, draftId);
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
      // The ISA team enters the sales order number when releasing the request;
      // the requester gives the purchase number, which stays in the configuration.
      salesOrderNumber: "",
      data: draft as unknown as Prisma.InputJsonObject,
      createdById: request.authUser!.id,
    };
    let project;
    try {
      project = await prisma.$transaction(async (tx) => {
        const created = await tx.project.create({ data });
        // The draft's files go with it.
        if (savedDraft) await moveDraftAttachments(tx, savedDraft.id, created.id);
        await recordEvent(tx, {
          projectId: created.id, kind: "submitted", actor: request.authUser!,
          toStatus: created.status, message: describeWarnings(schemas.draftWarnings(draft)),
          // Everything the request holds, as it was submitted.
          changes: configurationChanges({}, draft, productName),
          ip: request.ip,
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

    // The draft became the request.
    if (savedDraft) await prisma.draft.deleteMany({ where: { id: savedDraft.id, userId: request.authUser!.id } });
    announce("delivery-check", project, request.authUser!.id, { actorName: request.authUser!.name });
    return reply.code(201).send({ project: toPublicProject(project, request.authUser!, await accountManagerNames()) });
  });
}

/** The listed keys of a row, for comparing what a PATCH changed. */
function pick(row: object, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((k) => [k, (row as Record<string, unknown>)[k]]));
}
