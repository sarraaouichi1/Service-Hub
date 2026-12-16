import type { Prisma, PrismaClient } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import type { AuditChange, AuditTargetType } from "@service-hub/shared";
import { prisma } from "../db.js";

type Db = PrismaClient | Prisma.TransactionClient;

/** Who did it: a signed-in person, or nobody (a failed sign-in, the system). */
export interface AuditActor { id: string; name: string; roles?: readonly string[] }

export interface AuditInput {
  actor: AuditActor | null;
  /** Shown when there is no actor, e.g. the address a failed sign-in tried. */
  actorName?: string;
  action: string;
  targetType: AuditTargetType;
  targetId?: string | number;
  targetName?: string;
  summary?: string;
  changes?: AuditChange[];
  projectId?: number | null;
  ip?: string;
}

/**
 * Appends one entry to the audit trail. Called in the same transaction as the
 * change it records wherever there is one, so a change is never on file
 * without its entry, nor an entry without its change. Nothing updates or
 * deletes these rows.
 */
export function audit(db: Db, entry: AuditInput) {
  return db.auditEntry.create({
    data: {
      actorId: entry.actor?.id ?? null,
      actorName: entry.actor?.name ?? entry.actorName ?? "Service Hub",
      actorRoles: [...(entry.actor?.roles ?? [])],
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId === undefined ? "" : String(entry.targetId),
      targetName: entry.targetName ?? "",
      summary: entry.summary ?? "",
      changes: (entry.changes ?? []) as unknown as Prisma.InputJsonArray,
      projectId: entry.projectId ?? null,
      ip: entry.ip ?? "",
    },
  });
}

/**
 * The same, for a route: the signed-in person and their address come from the
 * request. Pass the transaction the change is written in, so the change and
 * its entry are saved together or not at all.
 */
export function auditRequest(request: FastifyRequest, entry: Omit<AuditInput, "actor" | "ip"> & { actor?: AuditActor | null }, db: Db = prisma) {
  return audit(db, { ...entry, actor: entry.actor === undefined ? request.authUser ?? null : entry.actor, ip: request.ip });
}
