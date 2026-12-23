import { z } from "zod";
import type { AuditChange } from "./audit.js";

/**
 * A person's own two lists: their notifications (messages addressed to them,
 * read and cleared) and My activity (a read-only timeline built from the audit
 * trail). The API filters with the schemas below and the pages send them, so
 * the two sides can't disagree about a filter.
 */

// ── Notifications ───────────────────────────────────────────────────────

/** Notifications older than this are archived: out of the inbox and the bell, still listed under Archived. */
export const NOTIFICATION_ARCHIVE_DAYS = 90;

/**
 * Action needed: the person told holds the next step. Update: a request moved
 * on. Comment: someone wrote on a request.
 */
export const NOTIFICATION_CATEGORIES = ["action", "update", "comment"] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategory, string> = {
  action: "Action needed",
  update: "Status updates",
  comment: "Comments",
};

/**
 * Workflow steps that hand the request to whoever is told. They ask for action
 * only from the people who hold the step, not from an Account Manager who is
 * copied in.
 */
export const ACTION_EVENTS: readonly string[] = ["delivery-check", "ready-for-deployment", "sent-back", "resubmitted", "reopened"];

/** What a notification is, for the person it is addressed to. */
export function notificationCategory(event: string | null | undefined, holdsStep: boolean): NotificationCategory {
  if (event === "comment") return "comment";
  return event && holdsStep && ACTION_EVENTS.includes(event) ? "action" : "update";
}

/**
 * action ("Needs you"): action needed and not yet handled · inbox ("All"):
 * everything not archived · unread · handled: action needed that someone has
 * since taken care of · archived.
 */
export const NOTIFICATION_VIEWS = ["action", "inbox", "unread", "handled", "archived"] as const;
export type NotificationView = (typeof NOTIFICATION_VIEWS)[number];

export const NOTIFICATION_VIEW_LABELS: Record<NotificationView, string> = {
  action: "Needs you", inbox: "All", unread: "Unread", handled: "Handled", archived: "Archived",
};

/** Whether a notification still asks this person for something. */
export const isOpenTask = (n: { category: string; handledAt: string | Date | null }) => n.category === "action" && !n.handledAt;

/**
 * The button on a task: it opens the page where the step is taken, never takes
 * the step itself, so nothing is confirmed by a stray click in the bell.
 */
export function notificationCta(event: string | null | undefined): string {
  switch (event) {
    case "delivery-check": return "Open the Delivery Check";
    case "ready-for-deployment": return "Open the configuration";
    case "sent-back": return "Make the changes";
    case "resubmitted": return "Review the changes";
    case "reopened": return "Open the request";
    case "cancellation-recorded": case "cancellation-due": case "cancellation-notice": case "cancellation-reminder":
    case "cancellation-invoicing-stopped": return "Open the cancellation";
    default: return "Open";
  }
}

export const notificationQuerySchema = z.object({
  view: z.enum(NOTIFICATION_VIEWS).default("inbox"),
  category: z.enum(NOTIFICATION_CATEGORIES).optional(),
  q: z.string().trim().max(200).optional(),
  project: z.coerce.number().int().positive().optional(),
  // Instants: the page sends the start and end of the days picked in the person's own time zone.
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type NotificationQuery = z.input<typeof notificationQuerySchema>;

/** Marks notifications read or unread: the ones named, or every one of the caller's. */
export const notificationMarkSchema = z.object({
  ids: z.array(z.number().int().positive()).max(500).optional(),
  all: z.boolean().optional(),
  read: z.boolean().default(true),
}).refine((v) => v.all || (v.ids?.length ?? 0) > 0, { message: "Name the notifications, or ask for all of them" });

export interface NotificationCounts {
  /** Unread in the inbox (archived ones aren't counted). */
  unread: number;
  /** Action needed and not yet handled, in the inbox: the bell's red count. */
  action: number;
  /** Sent in the last 7 days. */
  week: number;
  /** The number on the bell: unread plus open tasks, as the user asked (a task still unread counts in both). */
  bell: number;
  /** Everything in the inbox, read or not (archived ones aren't counted): the All tab. */
  all: number;
}

/** Whether a notification is old enough to be archived. */
export const isArchived = (createdAt: string | Date, now: Date = new Date()) =>
  now.getTime() - new Date(createdAt).getTime() > NOTIFICATION_ARCHIVE_DAYS * 86_400_000;

// ── My activity ─────────────────────────────────────────────────────────

/** mine: what I did · others: what others did to my requests · all: both. */
export const ACTIVITY_SCOPES = ["all", "mine", "others"] as const;
export type ActivityScope = (typeof ACTIVITY_SCOPES)[number];

/**
 * The timeline's kinds of entry, by audit action. Anything not listed is
 * "Other" (a request edited, an administrator's change, a profile update).
 */
export const ACTIVITY_GROUPS = [
  { id: "submitted", label: "Submitted", actions: ["request.submitted", "request.resubmitted", "request.change-requested"] },
  { id: "approved", label: "Approved", actions: ["request.confirmed"] },
  { id: "sent-back", label: "Sent back", actions: ["request.sent-back"] },
  { id: "live", label: "Live", actions: ["request.deployed", "request.change-applied"] },
  { id: "closed", label: "Rejected or withdrawn", actions: ["request.rejected", "request.withdrawn", "request.reopened"] },
  { id: "comments", label: "Comments", actions: ["request.comment"] },
  { id: "files", label: "Files", actions: ["request.file-added", "request.file-removed", "request.file-downloaded"] },
] as const;
export type ActivityGroup = (typeof ACTIVITY_GROUPS)[number]["id"] | "other";

export const activityGroupOf = (action: string): ActivityGroup =>
  ACTIVITY_GROUPS.find((g) => (g.actions as readonly string[]).includes(action))?.id ?? "other";

/**
 * Steps after which a request is "mine" to follow even if someone else
 * submitted it: what Sales released, DevOps set up or sent back.
 */
export const FOLLOWED_ACTIONS: readonly string[] = [
  "request.confirmed", "request.deployed", "request.change-applied", "request.sent-back", "request.rejected",
];

/** Sign-ins live under Settings → Security, not in the timeline. */
export const ACTIVITY_EXCLUDED_ACTIONS: readonly string[] = [
  "account.signed-in", "account.sign-in-failed", "account.signed-out", "account.session-ended", "account.other-sessions-ended",
];

export const activityQuerySchema = z.object({
  scope: z.enum(ACTIVITY_SCOPES).default("all"),
  group: z.string().refine((v): v is ActivityGroup => v === "other" || ACTIVITY_GROUPS.some((g) => g.id === v), "No such kind of entry").optional(),
  q: z.string().trim().max(200).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ActivityQuery = z.input<typeof activityQuerySchema>;

export interface ActivityEntry {
  id: number;
  createdAt: string;
  /** I did it; otherwise someone did it to a request I follow. */
  mine: boolean;
  actorName: string;
  actorRoles: string[];
  action: string;
  group: ActivityGroup;
  targetType: string;
  targetName: string;
  summary: string;
  changes: AuditChange[];
  projectId: number | null;
  projectExists: boolean;
}

/** The milestones the summary counts. */
export const ACTIVITY_SUMMARY_GROUPS = ["submitted", "approved", "sent-back", "live"] as const;

/**
 * The last 30 days at a glance: each milestone, by me or on a request I
 * follow. A Requester sees their requests approved and put live; Sales what it
 * released; DevOps what it put live or sent back.
 */
export type ActivitySummary = Record<(typeof ACTIVITY_SUMMARY_GROUPS)[number], number>;

export const ACTIVITY_SUMMARY_DAYS = 30;
