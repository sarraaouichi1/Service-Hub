import type { FastifyInstance } from "fastify";
import type { Prisma } from "@prisma/client";
import { REQUEST_SECTIONS, can, createOnboardingSchemas, normalizeDraft, parseProducts } from "@service-hub/shared";
import type { AuthUser, DraftSummary, OnboardingForm } from "@service-hub/shared";
import { prisma } from "../db.js";
import { requirePermission, requireSignedIn } from "../rbac/guard.js";
import { mergeSecrets, withoutSecrets } from "../data/secrets.js";
import { loadRuleOverrides } from "../data/ruleOverrides.js";

/**
 * A person's drafts: requests they are still filling in. Several at once —
 * starting a new onboarding adds one and never replaces another.
 *
 * Credentials typed into a draft are kept with it but never sent back; a read
 * lists their field names instead, so the form can show "stored", and a save
 * with a blank credential keeps the one on file.
 */

/** Enough for anyone's real work; a runaway script stops here. */
export const MAX_DRAFTS = 25;

const asJson = (form: OnboardingForm) => form as unknown as Prisma.InputJsonObject;

async function summarise(user: AuthUser, rows: { id: number; data: unknown; origin: string; createdAt: Date; updatedAt: Date }[]): Promise<DraftSummary[]> {
  const schemas = createOnboardingSchemas(await loadRuleOverrides(), {
    requireDeliveryCheck: can(user.permissions, "project:delivery-check"),
  });
  return rows.map((row) => {
    const form = normalizeDraft(row.data as OnboardingForm);
    return {
      id: row.id,
      title: form.opName?.trim() || "Untitled onboarding",
      products: parseProducts(form.product),
      country: form.country ?? "",
      opId: form.opId ?? "",
      cellComputers: form.cellComputers?.length ?? 0,
      facilities: form.facilities?.length ?? 0,
      sectionsDone: REQUEST_SECTIONS.map((s) => Object.keys(schemas.validateStep(s.step, form)).length === 0),
      ready: schemas.isDraftComplete(form),
      origin: row.origin,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}

function opened(row: { id: number; data: unknown; origin: string; updatedAt: Date }) {
  const { draft, secretsOnFile } = withoutSecrets(normalizeDraft(row.data as OnboardingForm));
  return { id: row.id, draft, secretsOnFile, origin: row.origin, updatedAt: row.updatedAt };
}

const tooMany = { message: `You have ${MAX_DRAFTS} drafts already. Submit or delete one before starting another.` };

/** The caller's draft with this id, or null — someone else's is answered as missing. */
async function ownDraft(id: number, user: AuthUser) {
  if (!Number.isInteger(id)) return null;
  const row = await prisma.draft.findUnique({ where: { id } });
  return row && row.userId === user.id ? row : null;
}

/** Creates a draft for this person, refusing past the limit. Also used by the Excel import. */
export async function createDraft(userId: string, data: OnboardingForm, origin = "") {
  if ((await prisma.draft.count({ where: { userId } })) >= MAX_DRAFTS) return null;
  return prisma.draft.create({ data: { userId, data: asJson(normalizeDraft(data)), origin } });
}

/** The credentials kept with a draft, to fold back into a submission of it. */
export async function draftForSubmission(userId: string, draftId: number | null) {
  const row = draftId !== null
    ? await prisma.draft.findFirst({ where: { id: draftId, userId } })
    : await prisma.draft.findFirst({ where: { userId }, orderBy: { updatedAt: "desc" } });
  return row;
}

export async function draftRoutes(app: FastifyInstance) {
  app.get("/drafts", { preHandler: requireSignedIn }, async (request) => {
    const rows = await prisma.draft.findMany({ where: { userId: request.authUser!.id }, orderBy: { updatedAt: "desc" } });
    return { drafts: await summarise(request.authUser!, rows), limit: MAX_DRAFTS };
  });

  app.post("/drafts", { preHandler: requirePermission("project:update") }, async (request, reply) => {
    const row = await createDraft(request.authUser!.id, (request.body ?? {}) as OnboardingForm);
    if (!row) return reply.code(409).send(tooMany);
    return reply.code(201).send(opened(row));
  });

  app.get<{ Params: { id: string } }>("/drafts/:id", { preHandler: requireSignedIn }, async (request, reply) => {
    const row = await ownDraft(Number(request.params.id), request.authUser!);
    if (!row) return reply.code(404).send({ message: "That draft doesn't exist any more — it may have been submitted or deleted." });
    return opened(row);
  });

  app.put<{ Params: { id: string } }>("/drafts/:id", { preHandler: requirePermission("project:update") }, async (request, reply) => {
    const row = await ownDraft(Number(request.params.id), request.authUser!);
    if (!row) return reply.code(404).send({ message: "That draft doesn't exist any more — it may have been submitted or deleted." });
    const merged = mergeSecrets(normalizeDraft((request.body ?? {}) as OnboardingForm), normalizeDraft(row.data as OnboardingForm));
    return opened(await prisma.draft.update({ where: { id: row.id }, data: { data: asJson(merged) } }));
  });

  app.delete<{ Params: { id: string } }>("/drafts/:id", { preHandler: requireSignedIn }, async (request, reply) => {
    const row = await ownDraft(Number(request.params.id), request.authUser!);
    if (!row) return reply.code(404).send({ message: "No such draft" });
    await prisma.draft.delete({ where: { id: row.id } });
    return reply.code(204).send();
  });

  // ── The single-draft API from before v1.5 ────────────────────────────────
  // Kept for scripts and older pages: it works on the person's most recently
  // saved draft, creating one when they have none.
  app.get("/draft", { preHandler: requireSignedIn }, async (request) => {
    const row = await prisma.draft.findFirst({ where: { userId: request.authUser!.id }, orderBy: { updatedAt: "desc" } });
    if (!row) return { draft: null, secretsOnFile: [], updatedAt: null };
    const { draft, secretsOnFile, updatedAt } = opened(row);
    return { draft, secretsOnFile, updatedAt };
  });

  app.put("/draft", { preHandler: requirePermission("project:update") }, async (request, reply) => {
    const userId = request.authUser!.id;
    const incoming = normalizeDraft((request.body ?? {}) as OnboardingForm);
    const latest = await prisma.draft.findFirst({ where: { userId }, orderBy: { updatedAt: "desc" } });
    const row = latest
      ? await prisma.draft.update({ where: { id: latest.id }, data: { data: asJson(mergeSecrets(incoming, normalizeDraft(latest.data as OnboardingForm))) } })
      : await createDraft(userId, incoming);
    if (!row) return reply.code(409).send(tooMany);
    const { draft, secretsOnFile, updatedAt } = opened(row);
    return { draft, secretsOnFile, updatedAt };
  });

  app.delete("/draft", { preHandler: requireSignedIn }, async (request, reply) => {
    const latest = await prisma.draft.findFirst({ where: { userId: request.authUser!.id }, orderBy: { updatedAt: "desc" } });
    if (latest) await prisma.draft.delete({ where: { id: latest.id } });
    return reply.code(204).send();
  });
}
