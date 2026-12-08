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
 *    sent back, and what was rejected;
 *  - may deploy (DevOps): what waits to be set up or changed, and what is live.
 */
export type FocusTarget =
  | { to: "/onboarding/review-queue" }
  | { to: "/onboarding/approved" }
  | { to: "/onboarding/projects"; status: ProjectStatus | "all" };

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
    { key: "sales", label: "Delivery Check", note: "Waiting for Sales to approve", tone: "sales-approval", match: (p) => p.status === "sales-approval", target: { to: "/onboarding/review-queue" } },
    { key: "devops", label: "Ready for deployment", note: "Waiting for DevOps to set up", tone: "approved", match: (p) => p.status === "approved", target: { to: "/onboarding/approved" } },
    { key: "live", label: "Onboarded", note: "Live on entervo smart", tone: "onboarded", match: (p) => p.status === "onboarded", target: { to: "/onboarding/projects", status: "onboarded" } },
  ],
};

const SALES: ProjectFocus = {
  includes: (p) => p.status === "sales-approval" || p.status === "rejected" || sentBackFrom(p, "sales-approval"),
  description: "Requests waiting for your approval, the ones you sent back, and the rejected ones.",
  cards: [
    total("Waiting, sent back or rejected"),
    { key: "waiting", label: "Delivery Check", note: "Waiting for your approval", tone: "sales-approval", match: (p) => p.status === "sales-approval", target: { to: "/onboarding/review-queue" } },
    { key: "sent-back", label: "Sent back", note: "With the requester to correct", tone: "changes-requested", match: (p) => sentBackFrom(p, "sales-approval"), target: { to: "/onboarding/projects", status: "changes-requested" } },
    { key: "rejected", label: "Rejected", note: "Closed without onboarding", tone: "rejected", match: (p) => p.status === "rejected", target: { to: "/onboarding/projects", status: "rejected" } },
  ],
};

const DEVOPS: ProjectFocus = {
  includes: (p) => p.status === "approved" || p.status === "onboarded" || sentBackFrom(p, "approved"),
  description: "Onboardings and change requests to set up, and the installations already live.",
  cards: [
    total("To set up, or already live"),
    { key: "new", label: "New onboardings", note: "Approved by Sales, to set up", tone: "approved", match: (p) => p.status === "approved" && !isChange(p), target: { to: "/onboarding/approved" } },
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
