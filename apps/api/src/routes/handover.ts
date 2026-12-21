import type { FastifyInstance } from "fastify";
import { handoverUpdateSchema, valueChanges, type HandoverView } from "@service-hub/shared";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { requirePermission } from "../rbac/guard.js";
import { auditRequest } from "../data/audit.js";
import { recordEvent } from "../data/projectEvents.js";
import { canSeeHandover, canSeeProject } from "../data/projectAccess.js";

interface StoredHandover { tenantName: string; clientId: string; clientSecret: string; at: string; by: string }

const stored = (value: unknown): StoredHandover | null =>
  value && typeof value === "object" && typeof (value as StoredHandover).tenantName === "string" ? (value as StoredHandover) : null;

/**
 * The e-receipt credentials DevOps hands the requester (shared/handover.ts).
 * They are set when DevOps completes the deployment (PATCH /projects/:id);
 * these routes read them, reveal the secret, and correct them.
 */
export async function handoverRoutes(app: FastifyInstance) {
  /** Finds the request and answers for whoever may not read its credentials. */
  async function load(id: number, request: Parameters<typeof canSeeProject>[0], reply: { code: (n: number) => { send: (b: unknown) => unknown } }) {
    const project = await prisma.project.findUnique({ where: { id } });
    // 404 for a request someone may not see at all, as elsewhere, so ids can't be probed.
    if (!project || !canSeeProject(request, project)) { reply.code(404).send({ message: "No such project" }); return null; }
    if (!canSeeHandover(request, project)) {
      reply.code(403).send({ message: "Only the requester, DevOps and administrators see the e-receipt credentials" });
      return null;
    }
    return project;
  }

  app.get<{ Params: { id: string } }>("/projects/:id/handover", { preHandler: requirePermission("project:read") }, async (request, reply) => {
    const project = await load(Number(request.params.id), request.authUser!, reply);
    if (!project) return;
    const h = stored(project.handover);
    const handover: HandoverView | null = h
      ? { tenantName: h.tenantName, clientId: h.clientId, hasSecret: Boolean(h.clientSecret), handedOverAt: h.at, handedOverBy: h.by }
      : null;
    return { handover };
  });

  /** The secret itself, on request; each time is recorded. */
  app.post<{ Params: { id: string } }>("/projects/:id/handover/reveal", { preHandler: requirePermission("project:read") }, async (request, reply) => {
    const project = await load(Number(request.params.id), request.authUser!, reply);
    if (!project) return;
    const h = stored(project.handover);
    if (!h?.clientSecret) return reply.code(404).send({ message: "No client secret has been handed over for this request" });
    await auditRequest(request, {
      action: "request.credentials-viewed", targetType: "request", targetId: project.id, targetName: project.name, projectId: project.id,
    });
    return { clientSecret: h.clientSecret };
  });

  /** DevOps corrects what it handed over. A blank secret keeps the one on file. */
  app.put<{ Params: { id: string } }>("/projects/:id/handover", { preHandler: requirePermission("project:deploy") }, async (request, reply) => {
    const parsed = handoverUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      const fieldErrors = Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message]));
      return reply.code(422).send({ message: "Check the credentials", fieldErrors });
    }
    const project = await load(Number(request.params.id), request.authUser!, reply);
    if (!project) return;
    const before = stored(project.handover);
    if (!before) return reply.code(409).send({ message: "These credentials are handed over when the deployment is completed" });
    const next = { ...parsed.data, clientSecret: parsed.data.clientSecret || before.clientSecret };
    const changes = valueChanges(
      { tenantName: before.tenantName, clientId: before.clientId, clientSecret: before.clientSecret },
      { tenantName: next.tenantName, clientId: next.clientId, clientSecret: next.clientSecret },
    );
    if (changes.length === 0) return { changed: false };
    const user = request.authUser!;
    await prisma.$transaction(async (tx) => {
      await tx.project.update({
        where: { id: project.id },
        data: { handover: { ...next, at: new Date().toISOString(), by: user.name } as Prisma.InputJsonObject, version: { increment: 1 } },
      });
      await recordEvent(tx, {
        projectId: project.id, kind: "updated", action: "request.credentials-updated", actor: user,
        message: "", changes, ip: request.ip,
      });
    });
    return { changed: true };
  });
}
