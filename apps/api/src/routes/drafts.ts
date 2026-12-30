import type { FastifyInstance } from "fastify";
import { auditRequest } from "../data/audit.js";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  REQUEST_SECTIONS, can, combineSheetImports, createOnboardingSchemas, normalizeDraft, parseProducts, readOnboardingSheet,
  type SheetImport,
} from "@service-hub/shared";
import type { AuthUser, DraftSummary, OnboardingForm } from "@service-hub/shared";
import { prisma } from "../db.js";
import { requirePermission, requireSignedIn } from "../rbac/guard.js";
import { mergeSecrets, withoutSecrets } from "../data/secrets.js";
import { loadRuleOverrides } from "../data/ruleOverrides.js";
import { WorkbookError, readWorkbook } from "../data/xlsxReader.js";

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
  // Credentials count, as in the form: the stored draft holds them, so a part
  // is complete here exactly when the wizard ticks it.
  const schemas = createOnboardingSchemas(await loadRuleOverrides(), {
    requireSecrets: true,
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
      sectionsDone: REQUEST_SECTIONS.map((s) => schemas.isStepComplete(s.step, form)),
      ready: schemas.isDraftComplete(form),
      origin: row.origin,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}

function opened(row: { id: number; data: unknown; origin: string; updatedAt: Date }) {
  const { draft, secretsOnFile } = withoutSecrets(withPurchaseNumber(normalizeDraft(row.data as OnboardingForm)));
  return { id: row.id, draft, secretsOnFile, origin: row.origin, updatedAt: row.updatedAt };
}

/**
 * Until v1.8 the Delivery Check's one number box was stored as the sales
 * order number, even after it was relabelled "Purchase number". The requester
 * typed a purchase number there; a draft still holding one opens with it where
 * it now belongs. Only drafts: a submitted request's number was the sales order.
 */
function withPurchaseNumber(form: OnboardingForm): OnboardingForm {
  if (!form.salesOrderNumber || form.purchaseNumber) return form;
  const { salesOrderNumber, ...rest } = form;
  return { ...rest, purchaseNumber: salesOrderNumber };
}

/**
 * A form as a client sends it: a plain object. Stored drafts are checked only
 * when submitted, but a list or a string here reached normalizeDraft and came
 * back as a 500 instead of saying what was wrong.
 */
export function formBody(body: unknown, fallback: OnboardingForm | null = {}): OnboardingForm | null {
  if (body === undefined || body === null) return fallback;
  return typeof body === "object" && !Array.isArray(body) ? (body as OnboardingForm) : null;
}
export const NOT_A_FORM = { message: "Send the form as a JSON object of its fields." };

const tooMany = { message: `You have ${MAX_DRAFTS} drafts already. Submit or delete one before starting another.` };

/** The caller's draft with this id, or null — someone else's is answered as missing. */
async function ownDraft(id: number, user: AuthUser) {
  if (!Number.isInteger(id)) return null;
  const row = await prisma.draft.findUnique({ where: { id } });
  return row && row.userId === user.id ? row : null;
}

/** Creates a draft for this person, refusing past the limit. Also used by the Excel import. */
export async function createDraft(userId: string, data: OnboardingForm, origin = "", db: Prisma.TransactionClient | typeof prisma = prisma) {
  if ((await db.draft.count({ where: { userId } })) >= MAX_DRAFTS) return null;
  return db.draft.create({ data: { userId, data: asJson(normalizeDraft(data)), origin } });
}

/** The person's draft a submission names, to fold its credentials back in. Never another one. */
export async function draftForSubmission(userId: string, draftId: number) {
  return prisma.draft.findFirst({ where: { id: draftId, userId } });
}

/** One sheet per product, a few megabytes each: what the S&B sheets are. */
const MAX_FILES = 3;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const importSchema = z.object({
  files: z.array(z.object({
    name: z.string().min(1).max(200),
    // base64; ~4/3 of the file's size
    data: z.string().max(Math.ceil(MAX_FILE_BYTES * 4 / 3) + 8),
  })).min(1).max(MAX_FILES),
  /** False (the default) only reads the sheets and says what would be filled; true also creates the draft. */
  create: z.boolean().optional(),
});

export async function draftRoutes(app: FastifyInstance) {
  /**
   * Onboarding sheets (the S&B .xlsm/.xlsx) read into a new draft. Several
   * sheets for the same operator — one per product — become one draft. Nothing
   * is submitted: the person checks the draft in the form like any other.
   */
  app.post("/drafts/import", { preHandler: requirePermission("project:update"), bodyLimit: MAX_FILES * MAX_FILE_BYTES * 2 }, async (request, reply) => {
    const parsed = importSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: `Choose up to ${MAX_FILES} Excel files of at most ${MAX_FILE_BYTES / 1024 / 1024} MB each.` });
    }
    const sheets: ({ file: string } & ({ error: string } | Omit<SheetImport, "form">))[] = [];
    const read: SheetImport[] = [];
    for (const file of parsed.data.files) {
      if (!/\.(xlsx|xlsm)$/i.test(file.name)) {
        sheets.push({ file: file.name, error: file.name.toLowerCase().endsWith(".xls") ? "Old .xls format: save it as .xlsx or .xlsm in Excel first." : "Not an Excel workbook (.xlsx or .xlsm)." });
        continue;
      }
      const bytes = Buffer.from(file.data, "base64");
      if (bytes.length > MAX_FILE_BYTES) { sheets.push({ file: file.name, error: "Larger than 5 MB — that isn't an onboarding sheet." }); continue; }
      try {
        const workbook = readWorkbook(bytes);
        const result = readOnboardingSheet(workbook.cells, { checkboxes: workbook.checkboxes });
        if ("error" in result) { sheets.push({ file: file.name, error: result.error }); continue; }
        if (read.some((r) => r.template === result.template)) {
          sheets.push({ file: file.name, error: `A second ${result.title} sheet: import one sheet per product.` });
          continue;
        }
        const { form: _form, ...summary } = result;
        void _form;
        sheets.push({ file: file.name, ...summary });
        read.push(result);
      } catch (error) {
        if (error instanceof WorkbookError) { sheets.push({ file: file.name, error: error.message }); continue; }
        throw error;
      }
    }
    if (read.length === 0) return reply.code(422).send({ message: "None of the files could be imported.", sheets });

    const combined = combineSheetImports(read);
    const form = normalizeDraft(combined.form);
    const preview = {
      sheets,
      notes: combined.notes,
      draft: {
        title: form.opName?.trim() || "Untitled onboarding",
        products: combined.products,
        opId: form.opId ?? "",
        country: form.country ?? "",
        cellComputers: form.cellComputers?.length ?? 0,
        facilities: form.facilities?.length ?? 0,
        filled: read.reduce((n, r) => n + r.filled, 0),
      },
    };
    if (!parsed.data.create) return preview;
    const origin = parsed.data.files.filter((f) => sheets.some((s) => s.file === f.name && !("error" in s))).map((f) => f.name).join(", ");
    const row = await prisma.$transaction(async (tx) => {
      const created = await createDraft(request.authUser!.id, form, origin.slice(0, 500), tx);
      if (created) await auditRequest(request, { action: "draft.imported", targetType: "draft", targetId: created.id, targetName: preview.draft.title, summary: `${origin} · ${preview.draft.filled} fields filled` }, tx);
      return created;
    });
    if (!row) return reply.code(409).send(tooMany);
    return reply.code(201).send({ ...preview, created: opened(row) });
  });

  app.get("/drafts", { preHandler: requireSignedIn }, async (request) => {
    const rows = await prisma.draft.findMany({ where: { userId: request.authUser!.id }, orderBy: { updatedAt: "desc" } });
    return { drafts: await summarise(request.authUser!, rows), limit: MAX_DRAFTS };
  });

  app.post("/drafts", { preHandler: requirePermission("project:update") }, async (request, reply) => {
    const body = formBody(request.body);
    if (!body) return reply.code(400).send(NOT_A_FORM);
    const row = await createDraft(request.authUser!.id, body);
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
    const body = formBody(request.body);
    if (!body) return reply.code(400).send(NOT_A_FORM);
    const merged = mergeSecrets(normalizeDraft(body), normalizeDraft(row.data as OnboardingForm));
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
    const body = formBody(request.body);
    if (!body) return reply.code(400).send(NOT_A_FORM);
    const incoming = normalizeDraft(body);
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
