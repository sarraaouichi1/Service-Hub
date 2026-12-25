import type { Prisma, PrismaClient } from "@prisma/client";
import type { AuditChange, ProjectEventKind } from "@service-hub/shared";
import { audit } from "./audit.js";

type Db = PrismaClient | Prisma.TransactionClient;

export interface EventInput {
  projectId: number;
  kind: ProjectEventKind;
  actor: { id: string; name: string; roles?: readonly string[] } | null;
  fromStatus?: string | null;
  toStatus?: string | null;
  message?: string;
  sections?: string[];
  /** Exactly what changed, from `configurationChanges` / `valueChanges`. */
  changes?: AuditChange[];
  /** The audit trail's name for it when `request.<kind>` is too broad, e.g. request.file-added. */
  action?: string;
  /** The caller's address, for the audit trail. */
  ip?: string;
}

/** Adds one entry to a request's history. Called in the same transaction as the change it records. */
export async function recordEvent(db: Db, event: EventInput) {
  const roles = [...(event.actor?.roles ?? [])];
  // A step that moved the request records the move like any other change.
  const moved = event.fromStatus && event.toStatus && event.fromStatus !== event.toStatus;
  const changes = moved && !(event.changes ?? []).some((c) => c.field === "status")
    ? [...(event.changes ?? []), { field: "status", label: "Status", from: event.fromStatus!, to: event.toStatus! }]
    : event.changes ?? [];
  const row = await db.projectEvent.create({
    data: {
      projectId: event.projectId,
      kind: event.kind,
      actorId: event.actor?.id ?? null,
      actorName: event.actor?.name ?? "Service Hub",
      actorRoles: roles,
      fromStatus: event.fromStatus ?? null,
      toStatus: event.toStatus ?? null,
      message: event.message ?? "",
      sections: event.sections ?? [],
      changes: changes as unknown as Prisma.InputJsonArray,
    },
  });
  // The request's history and the audit trail are written together: the
  // history is the trail's view of one request.
  const project = await db.project.findUnique({ where: { id: event.projectId }, select: { name: true } });
  await audit(db, {
    actor: event.actor, action: event.action ?? `request.${event.kind}`,
    targetType: "request", targetId: event.projectId, targetName: project?.name ?? "",
    summary: [event.message ?? "", event.sections?.length ? `Sections: ${event.sections.join(", ")}` : ""].filter(Boolean).join(" · "),
    changes, projectId: event.projectId, ip: event.ip,
  });
  return row;
}

/** Raised when a write names a version of the request that is no longer current. */
export class StaleVersionError extends Error {
  constructor() {
    super("Someone else changed this request a moment ago. Reload to see the latest version, then try again.");
  }
}

/**
 * Writes to a project only if it is still at the version the caller saw, and
 * bumps the version. A caller that sends no version (a script) is held to the
 * version the route read: the route checked its transitions against that row,
 * and without the check two "onboarded" at once both applied the request.
 */
export async function writeProject(db: Db, id: number, version: number, data: Prisma.ProjectUpdateManyMutationInput) {
  const result = await db.project.updateMany({
    where: { id, version },
    data: { ...data, version: { increment: 1 } },
  });
  if (result.count === 0) throw new StaleVersionError();
}
