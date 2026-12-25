import type { FastifyInstance, FastifyReply } from "fastify";
import type { Attachment, Prisma, PrismaClient, Project } from "@prisma/client";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  ATTACHMENT_KINDS, MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, OPEN_STATUSES, attachmentKind, can, fileExtension,
  actsForRequest, type AttachmentInfo, type AuthUser,
} from "@service-hub/shared";
import { prisma } from "../db.js";
import { requirePermission, requireSignedIn } from "../rbac/guard.js";
import { canSeeProject } from "../data/projectAccess.js";
import { recordEvent } from "../data/projectEvents.js";

/**
 * Files that go with a request: uploaded to a draft while it is filled in,
 * moved to the request when it is submitted (`moveDraftAttachments`), and
 * added to a request while it is still open.
 *
 * Kept in the database (AttachmentBlob) until the hosting decision brings an
 * object store; `Attachment.storage` names where the bytes are, so moving them
 * later is a data migration, not an API change.
 */

const CONTENT_TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", pdf: "application/pdf",
  txt: "text/plain", csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xlsm: "application/vnd.ms-excel.sheet.macroEnabled.12",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pem: "application/x-pem-file", key: "application/octet-stream", p12: "application/x-pkcs12", pfx: "application/x-pkcs12",
  crt: "application/x-x509-ca-cert", cer: "application/x-x509-ca-cert", jks: "application/octet-stream",
};

/** The file's own first bytes must agree with its name, for the types that have a signature. */
function signatureMatches(ext: string, bytes: Buffer): boolean {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  switch (ext) {
    case "png": return starts(0x89, 0x50, 0x4e, 0x47);
    case "jpg": case "jpeg": return starts(0xff, 0xd8, 0xff);
    case "gif": return bytes.toString("latin1", 0, 6) === "GIF87a" || bytes.toString("latin1", 0, 6) === "GIF89a";
    case "webp": return bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP";
    case "pdf": return bytes.toString("latin1", 0, 5) === "%PDF-";
    case "xlsx": case "xlsm": case "docx": return starts(0x50, 0x4b, 0x03, 0x04);
    // Programs are refused whatever they are called.
    default: return !starts(0x4d, 0x5a) && !starts(0x7f, 0x45, 0x4c, 0x46);
  }
}

const uploadSchema = z.object({
  kind: z.enum(ATTACHMENT_KINDS.map((k) => k.id) as [string, ...string[]]),
  name: z.string().trim().min(1).max(200),
  data: z.string().max(Math.ceil(MAX_ATTACHMENT_BYTES * 4 / 3) + 8),
});

const OPEN = OPEN_STATUSES as readonly string[];

type Access = { list: boolean; upload: boolean; manage: (a: Attachment) => boolean; download: (a: Attachment) => boolean };

/** Who may do what with a draft's or a request's files. */
function draftAccess(user: AuthUser, draft: { userId: string }): Access {
  const own = draft.userId === user.id;
  return { list: own, upload: own, manage: () => own, download: () => own };
}
function projectAccess(user: AuthUser, project: Project): Access {
  const sees = canSeeProject(user, project);
  const open = OPEN.includes(project.status);
  const staff = can(user.permissions, "project:read-any");
  const override = can(user.permissions, "project:override");
  const involved = actsForRequest(user, project) || staff;
  return {
    list: sees,
    upload: sees && open && involved,
    manage: (a) => sees && open && (a.uploadedById === user.id || override),
    // A credential: its uploader, whoever deploys, and administrators.
    download: (a) => sees && (!a.restricted || a.uploadedById === user.id || can(user.permissions, "project:deploy") || override),
  };
}

const info = (a: Attachment, access: Access): AttachmentInfo => ({
  id: a.id, kind: a.kind as AttachmentInfo["kind"], name: a.name, contentType: a.contentType, size: a.size,
  restricted: a.restricted, uploadedByName: a.uploadedByName, createdAt: a.createdAt.toISOString(),
  canDownload: access.download(a), canDelete: access.manage(a),
});

/** On submit (or a change request made from a draft): the draft's files become the request's. */
export async function moveDraftAttachments(db: PrismaClient | Prisma.TransactionClient, draftId: number, projectId: number) {
  await db.attachment.updateMany({ where: { draftId }, data: { draftId: null, projectId } });
}

async function store(owner: { draftId?: number; projectId?: number }, user: AuthUser, body: unknown, reply: FastifyReply) {
  const parsed = uploadSchema.safeParse(body);
  if (!parsed.success) return reply.code(400).send({ message: `Choose a file of at most ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB.` });
  const kind = attachmentKind(parsed.data.kind)!;
  const ext = fileExtension(parsed.data.name);
  if (!(kind.extensions as readonly string[]).includes(ext)) {
    return reply.code(422).send({ message: `A ${kind.label.toLowerCase()} must be ${kind.extensions.map((e) => `.${e}`).join(", ")}.` });
  }
  const bytes = Buffer.from(parsed.data.data, "base64");
  if (bytes.length === 0) return reply.code(422).send({ message: "The file is empty." });
  if (bytes.length > MAX_ATTACHMENT_BYTES) return reply.code(422).send({ message: "Larger than 10 MB." });
  if (!signatureMatches(ext, bytes)) {
    return reply.code(422).send({ message: `${parsed.data.name} isn't really a .${ext} file. Export it again from the program that made it.` });
  }
  if ((await prisma.attachment.count({ where: owner })) >= MAX_ATTACHMENTS) {
    return reply.code(409).send({ message: `${MAX_ATTACHMENTS} files at most — remove one first.` });
  }
  // Only a plain file name is kept: no folders, no control characters.
  const name = [...parsed.data.name.split(/[\\/]/).pop()!].filter((ch) => ch.charCodeAt(0) >= 32 && ch !== '"').join("").slice(0, 200);
  const created = await prisma.attachment.create({
    data: {
      ...owner, kind: kind.id, name, contentType: CONTENT_TYPES[ext] ?? "application/octet-stream", size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"), restricted: kind.restricted,
      uploadedById: user.id, uploadedByName: user.name, blob: { create: { data: bytes } },
    },
  });
  return created;
}

export async function attachmentRoutes(app: FastifyInstance) {
  const bodyLimit = MAX_ATTACHMENT_BYTES * 2;

  app.get<{ Params: { id: string } }>("/drafts/:id/attachments", { preHandler: requireSignedIn }, async (request, reply) => {
    const draft = await prisma.draft.findUnique({ where: { id: Number(request.params.id) || 0 } });
    if (!draft || draft.userId !== request.authUser!.id) return reply.code(404).send({ message: "No such draft" });
    const access = draftAccess(request.authUser!, draft);
    const rows = await prisma.attachment.findMany({ where: { draftId: draft.id }, orderBy: { id: "asc" } });
    return { attachments: rows.map((a) => info(a, access)) };
  });

  app.post<{ Params: { id: string } }>("/drafts/:id/attachments", { preHandler: requirePermission("project:update"), bodyLimit }, async (request, reply) => {
    const draft = await prisma.draft.findUnique({ where: { id: Number(request.params.id) || 0 } });
    if (!draft || draft.userId !== request.authUser!.id) return reply.code(404).send({ message: "That draft doesn't exist any more." });
    const created = await store({ draftId: draft.id }, request.authUser!, request.body, reply);
    if (!created || !("id" in created)) return created;
    return reply.code(201).send({ attachment: info(created, draftAccess(request.authUser!, draft)) });
  });

  app.get<{ Params: { id: string } }>("/projects/:id/attachments", { preHandler: requirePermission("project:read") }, async (request, reply) => {
    const project = await prisma.project.findUnique({ where: { id: Number(request.params.id) || 0 } });
    if (!project || !canSeeProject(request.authUser!, project)) return reply.code(404).send({ message: "No such project" });
    const access = projectAccess(request.authUser!, project);
    const rows = await prisma.attachment.findMany({ where: { projectId: project.id }, orderBy: { id: "asc" } });
    return { attachments: rows.map((a) => info(a, access)), canUpload: access.upload };
  });

  app.post<{ Params: { id: string } }>("/projects/:id/attachments", { preHandler: requirePermission("project:read"), bodyLimit }, async (request, reply) => {
    const user = request.authUser!;
    const project = await prisma.project.findUnique({ where: { id: Number(request.params.id) || 0 } });
    if (!project || !canSeeProject(user, project)) return reply.code(404).send({ message: "No such project" });
    const access = projectAccess(user, project);
    if (!access.upload) {
      return reply.code(403).send({ message: OPEN.includes(project.status) ? "Only the submitter and S&B staff can add files to this request" : "This request is closed; files can't be added any more" });
    }
    const created = await store({ projectId: project.id }, user, request.body, reply);
    if (!created || !("id" in created)) return created;
    await recordEvent(prisma, { projectId: project.id, kind: "updated", action: "request.file-added", actor: user, message: `Attached ${created.name}`, ip: request.ip });
    return reply.code(201).send({ attachment: info(created, access) });
  });

  /** The file itself. Served as a download, never rendered: an uploaded file is never a page on our origin. */
  app.get<{ Params: { id: string } }>("/attachments/:id", { preHandler: requireSignedIn }, async (request, reply) => {
    const user = request.authUser!;
    const a = await prisma.attachment.findUnique({ where: { id: Number(request.params.id) || 0 }, include: { draft: true, project: true, blob: true } });
    const access = a?.draft ? draftAccess(user, a.draft) : a?.project ? projectAccess(user, a.project) : null;
    if (!a || !access || !access.list) return reply.code(404).send({ message: "No such file" });
    if (!access.download(a)) return reply.code(403).send({ message: "This is a credential: only whoever uploaded it and DevOps can download it." });
    if (!a.blob) return reply.code(410).send({ message: "The file's contents are no longer stored." });
    if (a.restricted && a.projectId) {
      await recordEvent(prisma, { projectId: a.projectId, kind: "updated", action: "request.file-downloaded", actor: user, message: `Downloaded the key file ${a.name}`, ip: request.ip });
    }
    // The quoted fallback name: printable ASCII without quote or backslash, so
    // an uploader's name can't close the quotes and add a parameter of its own.
    const ascii = a.name.replace(/[^\x20-\x7e]|["\\]/g, "_");
    return reply
      .header("content-type", a.contentType)
      .header("content-disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.name)}`)
      .header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'; sandbox")
      .header("cache-control", "private, no-store")
      .send(Buffer.from(a.blob.data));
  });

  app.delete<{ Params: { id: string } }>("/attachments/:id", { preHandler: requireSignedIn }, async (request, reply) => {
    const user = request.authUser!;
    const a = await prisma.attachment.findUnique({ where: { id: Number(request.params.id) || 0 }, include: { draft: true, project: true } });
    const access = a?.draft ? draftAccess(user, a.draft) : a?.project ? projectAccess(user, a.project) : null;
    if (!a || !access || !access.list) return reply.code(404).send({ message: "No such file" });
    if (!access.manage(a)) return reply.code(403).send({ message: "Only whoever added a file can remove it, while the request is open." });
    await prisma.attachment.delete({ where: { id: a.id } });
    if (a.projectId) await recordEvent(prisma, { projectId: a.projectId, kind: "updated", action: "request.file-removed", actor: user, message: `Removed ${a.name}`, ip: request.ip });
    return reply.code(204).send();
  });
}
