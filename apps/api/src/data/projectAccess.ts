import type { Prisma } from "@prisma/client";
import { actsForRequest, can, canSeeRequest, seesEveryCountry, type AuthUser } from "@service-hub/shared";
import { prisma } from "../db.js";

/** Partner → Account Manager name, for the projects table. */
export async function accountManagerNames(): Promise<Map<string, string>> {
  return new Map((await prisma.accountManager.findMany()).map((am) => [am.partner, am.name]));
}

/**
 * A project as list and detail endpoints return it. The stored configuration
 * carries credentials, so it never leaves through these — only through the
 * configuration endpoint, which strips them. `mine` says whether the caller
 * submitted it; `yours`, whether they are on its submitter's side (scope.ts:
 * the submitter, the same customer company, or the requesters and partners of
 * its country), and so may do what the submitter may.
 */
export function toPublicProject<T extends { data?: unknown; createdById: string | null; partner: string; country?: string | null; customerId?: number | null }>(
  project: T, user: AuthUser, managers?: Map<string, string>,
) {
  // The e-receipt credentials never travel with the project: only whether there are any.
  const { data: configuration, createdById, submissionKey: _key, handover, ...rest } = project as T & { submissionKey?: unknown; handover?: unknown };
  void _key;
  // The contract date and the purchase number are the configuration values the
  // projects table shows. Neither is a credential, and they are read here
  // rather than copied into columns so they can't drift from what was submitted.
  const stored = configuration as { contractDate?: unknown; purchaseNumber?: unknown } | null | undefined;
  const contractDate = stored?.contractDate;
  return {
    ...rest,
    contractValidUntil: typeof contractDate === "string" ? contractDate : "",
    purchaseNumber: typeof stored?.purchaseNumber === "string" ? stored.purchaseNumber : "",
    // The first demo requests were stored without one; there is nothing to
    // hold a contract date, and nothing for DevOps to copy.
    hasConfiguration: configuration != null,
    accountManager: managers?.get(project.partner) ?? "",
    mine: createdById === user.id,
    yours: actsForRequest(user, project),
    hasHandover: handover != null,
  };
}

/**
 * Who may read a request's e-receipt credentials: whoever is on the
 * requester's side (scope.ts), DevOps, who set them, and an administrator.
 */
export function canSeeHandover(user: AuthUser, project: { createdById: string | null; customerId?: number | null; country?: string | null }) {
  return actsForRequest(user, project) || can(user.permissions, "project:deploy") || can(user.permissions, "project:override");
}

/** Whether this person may see a given project's details (shared/scope.ts). */
export function canSeeProject(user: AuthUser, project: { createdById: string | null; customerId?: number | null; country?: string | null }) {
  return canSeeRequest(user, project);
}

/** The same rule as a database filter, for lists. */
export function projectScope(user: AuthUser): Prisma.ProjectWhereInput {
  if (seesEveryCountry(user)) return {};
  const or: Prisma.ProjectWhereInput[] = [{ createdById: user.id }];
  if (user.customerId != null) or.push({ customerId: user.customerId });
  if (can(user.permissions, "project:read-country") && user.countries?.length) or.push({ country: { in: [...user.countries] } });
  return { OR: or };
}
