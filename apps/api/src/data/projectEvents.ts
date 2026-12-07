import type { Prisma, PrismaClient } from "@prisma/client";
import type { ProjectEventKind } from "@service-hub/shared";

type Db = PrismaClient | Prisma.TransactionClient;

export interface EventInput {
  projectId: number;
  kind: ProjectEventKind;
  actor: { id: string; name: string } | null;
  fromStatus?: string | null;
  toStatus?: string | null;
  message?: string;
  sections?: string[];
}

/** Adds one entry to a request's history. Called in the same transaction as the change it records. */
export function recordEvent(db: Db, event: EventInput) {
  return db.projectEvent.create({
    data: {
      projectId: event.projectId,
      kind: event.kind,
      actorId: event.actor?.id ?? null,
      actorName: event.actor?.name ?? "Service Hub",
      fromStatus: event.fromStatus ?? null,
      toStatus: event.toStatus ?? null,
      message: event.message ?? "",
      sections: event.sections ?? [],
    },
  });
}

/** Raised when a write names a version of the request that is no longer current. */
export class StaleVersionError extends Error {
  constructor() {
    super("Someone else changed this request a moment ago. Reload to see the latest version, then try again.");
  }
}

/**
 * Writes to a project only if it is still at the version the caller saw, and
 * bumps the version. Without a version (older clients, scripts) the write
 * goes through, as it always did.
 */
export async function writeProject(db: Db, id: number, version: number | undefined, data: Prisma.ProjectUpdateManyMutationInput) {
  const result = await db.project.updateMany({
    where: { id, ...(version !== undefined ? { version } : {}) },
    data: { ...data, version: { increment: 1 } },
  });
  if (result.count === 0) throw new StaleVersionError();
}
