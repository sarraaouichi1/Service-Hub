import type { UserRole } from "./domain.js";

/**
 * Role-based access control.
 *
 * Roles say who someone is; permissions say what they may do. Every check in
 * the system — the API's route guards and the web app's UI gating — asks about
 * a *permission*, never a role. That way adding a role, or moving a capability
 * between roles, is a change to the table below and nothing else.
 *
 * This lives in the shared package precisely so the two sides cannot disagree
 * about what a role means. The server's answer is the one that counts: the
 * client uses these to decide what to *show*, the server to decide what to
 * *allow*, and a client that gets it wrong is a cosmetic bug, not a hole.
 */

export const PERMISSIONS = [
  "project:read",
  // Reading the full configuration of *any* project, not just one's own. A
  // submitted configuration holds IP addresses, ports and contacts, so roles
  // outside S&B see only the projects they created themselves.
  "project:read-any",
  // Reading and working on the requests and installations of one's own
  // countries (scope.ts): requesters and partners. Which countries is set by
  // an administrator on the account, so a colleague can carry on with a
  // request while its submitter is away.
  "project:read-country",
  "project:create",
  "project:update",
  "project:submit",
  // Filling in the Delivery Check step (contract date, Sales' confirmation)
  // before submitting. Without it a request is submitted without one and
  // Sales confirms afterwards — how customers and DevOps send requests in.
  "project:delivery-check",
  "project:review",
  "project:approve",
  "payment:confirm",
  "project:deploy",
  // Turning a request down, and taking it back up again. A commercial decision.
  "project:reject",
  // Acting on any request whatever its step or whoever submitted it: sending
  // it back from any step, withdrawing or resubmitting it on someone's behalf.
  "project:override",
  "patch:read",
  "patch:schedule",
  "template:read",
  "template:write",
  "rule:read",
  "rule:write",
  "user:read",
  "user:write",
  // A team manager's part of User management (v1.19): invite, and look after,
  // the requesters, partners and customers of their own countries
  // (`managesAccount` in scope.ts). Never administrators or S&B teams.
  "user:manage-team",
  "settings:read",
  "settings:write",
  "audit:read",
  // Which Account Manager looks after each partner / country organisation.
  "account-manager:read",
  "account-manager:write",
  // Email and Teams delivery: channel settings, test sends, the message log.
  "notification:manage",
  // Live installations: see them (scoped to the customer for customers and
  // partners), and ask for a change to one.
  "installation:read",
  "installation:change",
  // Customer companies: edit them and link user accounts to them.
  "customer:manage",
  // Recording a customer's cancellation of products on an installation, and
  // withdrawing it before its date (cancellations.ts): the onboarding team,
  // local technicians and the sales admin, who all receive them.
  "installation:cancel",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** What each role may do. The single source for both sides of the wire. */
export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  Admin: PERMISSIONS,
  // S&B staff who open onboarding requests (formerly "Project Manager"; the
  // rename is migration 20261208130000_requester_role). They work within
  // their countries, like partners; an account set to "All countries" sees
  // every one. Customers see their own company's requests.
  Requester: [
    "project:read", "project:read-country", "project:delivery-check", "project:create", "project:update", "project:submit",
    "template:read", "rule:read", "account-manager:read", "installation:read", "installation:change", "installation:cancel",
  ],
  // A requester who also looks after the team of their countries (v1.19), as
  // the UK team's manager asked: same request rights, plus inviting and
  // managing that team's accounts. Their countries are set by an administrator.
  Manager: [
    "project:read", "project:read-country", "project:delivery-check", "project:create", "project:update", "project:submit",
    "template:read", "rule:read", "account-manager:read", "installation:read", "installation:change", "installation:cancel",
    "user:manage-team",
  ],
  // Sales sees installations to confirm what a change request adds, but doesn't request changes.
  Sales: ["project:read", "project:read-any", "payment:confirm", "project:reject", "account-manager:read", "installation:read", "installation:cancel"],
  Reviewer: ["project:read", "project:read-any", "project:review", "project:approve", "rule:read", "audit:read"],
  // DevOps sets up what Sales released and applies change requests; it neither
  // opens requests nor asks for changes — those come from requesters, partners
  // and customers.
  DevOps: [
    "project:read", "project:read-any", "project:deploy", "patch:read", "patch:schedule",
    "template:read", "installation:read", "installation:cancel",
  ],
  // Everyone who fills in the wizard reads the country templates: choosing a
  // country prefills its locale from them.
  Partner: [
    "project:read", "project:read-country", "project:create", "project:update", "project:submit", "project:delivery-check", "template:read",
    "installation:read", "installation:change", "installation:cancel",
  ],
  // A customer (the operator) fills in and submits their own onboarding request.
  // …and later finds what they bought, and asks for changes to it.
  Customer: [
    "project:read", "project:create", "project:update", "project:submit", "template:read",
    "installation:read", "installation:change",
  ],
};

/**
 * The roles whose people are asked to do a step, Admin left out: an
 * administrator may do any step but isn't one of the team asked to. The
 * bell's tasks, the counts and "Waiting for you" all use this, so what one
 * says waits for someone the others say too. A view, not a guard: whether
 * someone may do the step is still `can`.
 */
export function stepRoles(permission: Permission): UserRole[] {
  return (Object.keys(ROLE_PERMISSIONS) as UserRole[]).filter((role) => role !== "Admin" && ROLE_PERMISSIONS[role].includes(permission));
}

/** Whether these roles make someone one of the people asked to do the step. */
export function holdsStep(roles: readonly string[] | undefined, permission: Permission): boolean {
  const asked = stepRoles(permission);
  return Boolean(roles?.some((role) => asked.includes(role as UserRole)));
}

/** Everything the given roles allow, flattened and de-duplicated. */
export function permissionsFor(roles: readonly UserRole[]): Permission[] {
  const granted = new Set<Permission>();
  for (const role of roles) {
    for (const permission of ROLE_PERMISSIONS[role] ?? []) granted.add(permission);
  }
  return [...granted];
}

/** True when the permissions cover the one asked for. */
export function can(
  held: readonly Permission[] | undefined,
  permission: Permission,
): boolean {
  return !!held?.includes(permission);
}

/** True when the permissions cover every one asked for. */
export function canAll(
  held: readonly Permission[] | undefined,
  permissions: readonly Permission[],
): boolean {
  return permissions.every((permission) => can(held, permission));
}

/** True when the permissions cover at least one of those asked for. */
export function canAny(
  held: readonly Permission[] | undefined,
  permissions: readonly Permission[],
): boolean {
  return permissions.some((permission) => can(held, permission));
}

/**
 * Roles held by people outside S&B. An account keeps to its side when its role
 * is changed: a customer's or partner's login must never gain an internal role
 * (a Requester sees every request of its countries), and an S&B colleague
 * isn't turned into a customer's or partner's account, which belong to that
 * company. Such a move is a new account — unless the account was never used
 * (never signed in, nothing submitted): then it has no access and no history
 * yet, and changing its side only corrects the role picked at invitation.
 */
export const EXTERNAL_ROLES: readonly UserRole[] = ["Partner", "Customer"];

/**
 * The roles a team manager may give (v1.19). Permissions still come with the
 * role, never per person: a manager chooses which of these someone has.
 */
export const TEAM_ROLES: readonly UserRole[] = ["Requester", "Partner", "Customer"];

/** The roles these permissions may give: every one for an administrator, the team's for a manager, none otherwise. */
export function grantableRoles(permissions: readonly Permission[] | undefined): readonly UserRole[] {
  if (can(permissions, "user:write")) return Object.keys(ROLE_PERMISSIONS) as UserRole[];
  if (can(permissions, "user:manage-team")) return TEAM_ROLES;
  return [];
}

const isExternal = (roles: readonly string[]) => roles.some((r) => (EXTERNAL_ROLES as readonly string[]).includes(r));

/** Why an account may not move from one set of roles to another, or null when it may. */
export function roleChangeProblem(from: readonly string[], to: readonly string[], opts: { used: boolean } = { used: true }): string | null {
  if (opts.used && isExternal(from) !== isExternal(to)) {
    return isExternal(from)
      ? "A partner's or customer's account can't be given an S&B role. Invite the person with an S&B account instead."
      : "An S&B account can't become a partner's or customer's account. Invite that person separately.";
  }
  return null;
}
