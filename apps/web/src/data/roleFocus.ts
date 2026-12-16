import type { Permission } from "@service-hub/shared";
import type { Project, ProjectStatus } from "../types";

/**
 * What each kind of user works on, so the dashboard, All projects and the
 * sidebar count show them that and nothing else. A view, not a permission:
 * Sales and DevOps can still open any request they're sent to (project:read-any);
 * they just aren't shown the rest of the pipeline in their lists.
 *
 * Decided by permission, never role, like everything else:
 *  - may create requests (requester, partner, customer, administrator): everything;
 *  - may confirm sales delivery (Sales): what waits for their approval, what they
 *    approved, and what was rejected;
 *  - may deploy (DevOps): what waits to be set up or changed, and what is live.
 */
/**
 * All projects' status filter: one status, everything, or "released" — the
 * new onboardings Sales has approved, wherever they are now (with DevOps or live).
 */
export type StatusFilter = ProjectStatus | "all" | "released";
export const STATUS_FILTERS_EXTRA = ["released"] as const;

export const releasedBySales = (p: Project) => (p.status === "approved" || p.status === "onboarded") && p.kind !== "change";

/** Whether a request passes All projects' status filter. */
export function matchesStatus(p: Project, status: StatusFilter): boolean {
  if (status === "all") return true;
  if (status === "released") return releasedBySales(p);
  return p.status === status;
}

export type FocusTarget =
  | { to: "/onboarding/review-queue" }
  | { to: "/onboarding/approved" }
  | { to: "/onboarding/projects"; status: StatusFilter };

export interface FocusCard {
  key: string;
  label: string;
  note: string;
  /** The status whose colour the card takes. */
  tone: ProjectStatus | "all";
  match: (p: Project) => boolean;
  target: FocusTarget;
}

export interface ProjectFocus {
  /** Whether this user's lists show the request at all. */
  includes: (p: Project) => boolean;
  /** All projects' heading line for this user. */
  description: string;
  /** Filters beyond single statuses that this user's All projects offers. */
  extraFilters?: { value: StatusFilter; label: string }[];
  /** The only filter chips offered (the one in use always shows). Absent: every status present. */
  chips?: readonly StatusFilter[];
  /** Requests that need this user's attention, listed first. */
  first?: (p: Project) => boolean;
  /** Statuses this user sees under another name. */
  statusLabels?: Partial<Record<ProjectStatus, string>>;
  cards: FocusCard[];
}

const sentBackFrom = (p: Project, status: ProjectStatus) => p.status === "changes-requested" && p.sentBackFrom === status;
const isChange = (p: Project) => p.kind === "change";

const total = (note: string): FocusCard => ({
  key: "total", label: "Total projects", note, tone: "all", match: () => true, target: { to: "/onboarding/projects", status: "all" },
});

const EVERYTHING: ProjectFocus = {
  includes: () => true,
  description: "Every onboarding project across all partners and products.",
  cards: [
    total("Every request in the hub"),
    { key: "sales", label: "Delivery Check", note: "Waiting for the ISA team", tone: "sales-approval", match: (p) => p.status === "sales-approval", target: { to: "/onboarding/review-queue" } },
    { key: "devops", label: "Ready for deployment", note: "Waiting for DevOps to set up", tone: "approved", match: (p) => p.status === "approved", target: { to: "/onboarding/approved" } },
    { key: "live", label: "Onboarded", note: "Live on entervo smart", tone: "onboarded", match: (p) => p.status === "onboarded", target: { to: "/onboarding/projects", status: "onboarded" } },
  ],
};

// Sales corrects and approves, or rejects; it doesn't send requests back
// (lifecycle.ts), so there is no "sent back" pile to show.
const SALES: ProjectFocus = {
  includes: (p) => p.status === "sales-approval" || p.status === "rejected" || releasedBySales(p),
  description: "Requests waiting for your approval, the ones you approved, and the rejected ones.",
  extraFilters: [{ value: "released", label: "Approved" }],
  // For Sales a released request is simply Approved: where DevOps has got to
  // with it (Ready for deployment, Onboarded) isn't Sales' concern.
  chips: ["all", "sales-approval", "released"],
  first: (p) => p.status === "sales-approval",
  statusLabels: { approved: "Approved", onboarded: "Approved" },
  cards: [
    total("Waiting, approved or rejected"),
    { key: "waiting", label: "Delivery Check", note: "Waiting for your approval", tone: "sales-approval", match: (p) => p.status === "sales-approval", target: { to: "/onboarding/review-queue" } },
    { key: "approved", label: "Approved", note: "Released by the ISA team — with DevOps or live", tone: "approved", match: releasedBySales, target: { to: "/onboarding/projects", status: "released" } },
    { key: "rejected", label: "Rejected", note: "Closed without onboarding", tone: "rejected", match: (p) => p.status === "rejected", target: { to: "/onboarding/projects", status: "rejected" } },
  ],
};

const DEVOPS: ProjectFocus = {
  includes: (p) => p.status === "approved" || p.status === "onboarded" || sentBackFrom(p, "approved"),
  description: "Onboardings and change requests to set up, and the installations already live.",
  cards: [
    total("To set up, or already live"),
    { key: "new", label: "New onboardings", note: "Released by the ISA team, to set up", tone: "approved", match: (p) => p.status === "approved" && !isChange(p), target: { to: "/onboarding/approved" } },
    { key: "changes", label: "Change requests", note: "To apply to an installation", tone: "approved", match: (p) => p.status === "approved" && isChange(p), target: { to: "/onboarding/approved" } },
    { key: "live", label: "Onboarded", note: "Live on entervo smart", tone: "onboarded", match: (p) => p.status === "onboarded", target: { to: "/onboarding/projects", status: "onboarded" } },
  ],
};

export function projectFocusFor(can: (permission: Permission) => boolean): ProjectFocus {
  if (can("project:create")) return EVERYTHING;
  if (can("payment:confirm")) return SALES;
  if (can("project:deploy")) return DEVOPS;
  return EVERYTHING;
}
