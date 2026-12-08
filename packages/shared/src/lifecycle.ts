import type { ProjectStatus } from "./domain.js";
import { can, type Permission } from "./rbac.js";

/**
 * What can happen to a submitted request besides moving forward.
 *
 * Written once and used on both sides: the API decides from it what to allow,
 * the web app what to draw. Like the RBAC table, the answer that counts is the
 * server's.
 *
 *   submitted ─► Delivery Check ─► Ready for deployment ─► Onboarded
 *                    │    ▲               │
 *        send back ──┤    └─ resubmit ────┤ send back
 *                    ▼                    ▼
 *              Changes requested ◄────────┘
 *
 *   reject (Delivery Check, changes requested) ─► Rejected ─► reopen
 *   withdraw (any open step) ─► Withdrawn
 */
export type LifecycleAction = "send-back" | "reject" | "reopen" | "withdraw" | "resubmit";

/**
 * Who holds a request at each step: whoever may move it on may also send it
 * back. Deriving this from the forward move keeps the two from drifting.
 */
export const STAGE_OWNER: Partial<Record<ProjectStatus, Permission>> = {
  "sales-approval": "payment:confirm",
  review: "project:approve",
  approved: "project:deploy",
};

/**
 * Steps whose owner decides rather than returns: at the Delivery Check, Sales
 * corrects what it can itself (the sales order number, the contract date) and
 * approves, or rejects — it doesn't send the request back.
 */
const NO_SEND_BACK: readonly ProjectStatus[] = ["sales-approval"];

/** Steps a request is still being worked on in. */
export const OPEN_STATUSES: readonly ProjectStatus[] = ["draft", "progress", "review", "sales-approval", "approved", "changes-requested"];

const WITHDRAWABLE: readonly ProjectStatus[] = ["review", "sales-approval", "approved", "changes-requested"];
const REJECTABLE: readonly ProjectStatus[] = ["review", "sales-approval", "changes-requested"];

export interface LifecycleSubject {
  status: string;
  /** True when the person asking submitted it. */
  mine?: boolean;
}

/** The actions this person may take on this request now, in the order a screen offers them. */
export function availableActions(project: LifecycleSubject, permissions: readonly Permission[] | undefined): LifecycleAction[] {
  const status = project.status as ProjectStatus;
  const override = can(permissions, "project:override");
  const actions: LifecycleAction[] = [];
  const owner = STAGE_OWNER[status];
  if (status === "changes-requested" && (project.mine || override)) actions.push("resubmit");
  if (owner && !NO_SEND_BACK.includes(status) && (can(permissions, owner) || override)) actions.push("send-back");
  if (REJECTABLE.includes(status) && can(permissions, "project:reject")) actions.push("reject");
  if (status === "rejected" && can(permissions, "project:reject")) actions.push("reopen");
  if (WITHDRAWABLE.includes(status) && ((project.mine && can(permissions, "project:submit")) || override)) actions.push("withdraw");
  return actions;
}

/**
 * Where each action leaves the request. `entry` is the step it started in when
 * submitted — Sales for most, straight to DevOps for a purely technical change
 * — which is where a reopened request starts again.
 */
export function actionTarget(
  action: LifecycleAction,
  project: { sentBackFrom?: string | null },
  entry: ProjectStatus,
): ProjectStatus {
  switch (action) {
    case "send-back": return "changes-requested";
    case "reject": return "rejected";
    case "withdraw": return "withdrawn";
    case "reopen": return entry;
    // Back to whoever sent it back, so the person who asked checks the fix.
    case "resubmit": return (project.sentBackFrom as ProjectStatus) || entry;
  }
}

/** Whether the action needs a written reason. A request never comes back without one. */
export const ACTION_NEEDS_MESSAGE: Record<LifecycleAction, boolean> = {
  "send-back": true, reject: true, reopen: false, withdraw: false, resubmit: false,
};

/**
 * The parts of a request a send-back can point at. Ids are stable (stored with
 * the event); `step` is the onboarding form section they correspond to.
 */
export const REQUEST_SECTIONS = [
  { id: "products", label: "Products", step: 0 },
  { id: "operator", label: "Operator", step: 1 },
  { id: "cells", label: "Cell computers", step: 2 },
  { id: "facilities", label: "Facilities", step: 3 },
  { id: "settings", label: "Product settings & payment", step: 4 },
  { id: "delivery", label: "Contract & delivery", step: 5 },
] as const;

export type RequestSectionId = (typeof REQUEST_SECTIONS)[number]["id"];
export const REQUEST_SECTION_IDS = REQUEST_SECTIONS.map((s) => s.id) as readonly RequestSectionId[];
