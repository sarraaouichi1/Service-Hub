// Presentation lookups — how the data is drawn, not the data itself.
// Everything that is server state now lives behind src/api/ and src/queries/.
// Colours are design tokens (design-system/tokens.css), never hex, so a palette
// change reaches every view.

import { processStage } from "@service-hub/shared";
import type { CancellationStatus, NotificationType, PatchSeverity, PatchStatus } from "@service-hub/shared";
import type { BadgeTone } from "../design-system/components/Badge";
import type { IconName, Project, ProjectStatus, RuleCategory, UserRole } from "../types";
import type { StatusMeta } from "../types";

/** A cancellation's state (shared/cancellations.ts), as its badge reads. */
export const CANCELLATION_STATUS: Record<CancellationStatus, StatusMeta> = {
  scheduled: { label: "Scheduled", cls: "badge-sales" },
  due: { label: "Switch-off pending", cls: "badge-rejected" },
  done: { label: "Done", cls: "badge-onboarded" },
  withdrawn: { label: "Withdrawn", cls: "badge-draft" },
};

export const STATUS_MAP: Record<ProjectStatus, StatusMeta> = {
  draft: { label: "Draft", cls: "badge-draft" },
  progress: { label: "In Progress", cls: "badge-progress" },
  review: { label: "Pending Review", cls: "badge-review" },
  approved: { label: "Ready for deployment", cls: "badge-approved" },
  "sales-approval": { label: "Delivery Check", cls: "badge-sales" },
  onboarded: { label: "Onboarded", cls: "badge-onboarded" },
  "changes-requested": { label: "Changes requested", cls: "badge-changes" },
  rejected: { label: "Rejected", cls: "badge-rejected" },
  withdrawn: { label: "Withdrawn", cls: "badge-withdrawn" },
};

/** Progress-bar and stat colour for a project status, shared by every view that draws one. */
export const STATUS_COLOR: Record<ProjectStatus, string> = {
  draft: "var(--status-draft)",
  progress: "var(--status-progress)",
  review: "var(--status-review)",
  approved: "var(--status-approved)",
  "sales-approval": "var(--status-sales)",
  onboarded: "var(--status-onboarded)",
  "changes-requested": "var(--status-changes)",
  rejected: "var(--status-rejected)",
  withdrawn: "var(--status-withdrawn)",
};

/** Completion percentage for a project's onboarding. */
/** How far along the process a request is (see `processStage`), as a bar's width. */
export const progressPct = (p: Project) => Math.round((processStage(p.status).step / 3) * 100);

/** Counts per status, derived from whatever the caller is showing. */
export const countByStatus = (projects: Project[] | undefined, status: ProjectStatus) =>
  (projects ?? []).filter((p) => p.status === status).length;

interface Tone { bg: string; color: string }

const TONE = {
  info: { bg: "var(--color-info-soft)", color: "var(--color-info-text)" },
  success: { bg: "var(--color-success-soft)", color: "var(--color-success-text)" },
  warning: { bg: "var(--color-warning-soft)", color: "var(--color-warning-text)" },
  danger: { bg: "var(--color-danger-soft)", color: "var(--color-danger-text)" },
  plum: { bg: "var(--sb-plum-50)", color: "var(--sb-plum-500)" },
  rose: { bg: "var(--sb-rose-50)", color: "var(--sb-rose-500)" },
  teal: { bg: "var(--sb-teal-50)", color: "var(--sb-teal-500)" },
  ink: { bg: "var(--sb-grey-900)", color: "var(--sb-sky-300)" },
  sky: { bg: "var(--sb-sky-50)", color: "var(--sb-sky-500)" },
} satisfies Record<string, Tone>;

export const RULE_CATEGORY_TONE: Record<RuleCategory, Tone> = {
  Network: TONE.info, System: TONE.success, Localisation: TONE.warning,
  Security: TONE.danger, Finance: TONE.plum, Contact: TONE.teal,
};

export const USER_ROLES: UserRole[] = [
  "Admin", "Requester", "Manager", "Sales", "Reviewer", "DevOps", "Partner", "Customer",
];

/**
 * How a role reads on screen. The stored role names stay as they are (they
 * key permissions and existing accounts); only the wording people see changes.
 */
export const ROLE_LABELS: Record<UserRole, string> = {
  Admin: "Admin", Requester: "Requester", Manager: "Team manager", Sales: "ISA team", Reviewer: "Reviewer",
  DevOps: "DevOps", Partner: "Partner", Customer: "Customer / Operator",
};
export const roleLabel = (role: UserRole | string) => ROLE_LABELS[role as UserRole] ?? role;

export const ROLE_COLORS: Record<UserRole, Tone> = {
  Admin: TONE.ink,
  Requester: TONE.info,
  Manager: TONE.sky,
  Sales: TONE.plum,
  Reviewer: TONE.warning,
  DevOps: TONE.teal,
  Partner: TONE.rose,
  Customer: TONE.success,
};

export const NOTIFICATION_STYLE: Record<NotificationType, { icon: IconName; tone: BadgeTone; bg: string; color: string }> = {
  submit: { icon: "package", tone: "info", bg: TONE.info.bg, color: TONE.info.color },
  approve: { icon: "check", tone: "success", bg: TONE.success.bg, color: TONE.success.color },
  reject: { icon: "alert", tone: "danger", bg: TONE.danger.bg, color: TONE.danger.color },
  info: { icon: "info", tone: "neutral", bg: TONE.ink.bg, color: TONE.ink.color },
};

export const PATCH_STATUS_META: Record<PatchStatus, { label: string; tone: BadgeTone }> = {
  deployed: { label: "Deployed", tone: "success" },
  scheduled: { label: "Scheduled", tone: "info" },
  testing: { label: "Testing", tone: "warning" },
  pending: { label: "Pending", tone: "neutral" },
};

export const PATCH_STATUS = PATCH_STATUS_META;

export const PATCH_SEVERITY_META: Record<PatchSeverity, { label: string; tone: BadgeTone }> = {
  Critical: { label: "Critical", tone: "danger" },
  High: { label: "High", tone: "warning" },
  Medium: { label: "Medium", tone: "neutral" },
  Low: { label: "Low", tone: "neutral" },
};

export const PATCH_SEVERITY_TONE: Record<PatchSeverity, BadgeTone> = {
  Critical: "danger",
  High: "warning",
  Medium: "neutral",
  Low: "neutral",
};

/**
 * How "New onboarding" opens for a role. A layout choice, not a permission:
 * what a role may do is still decided by `rbac.ts`. Customers fill the whole
 * request on one page, in the simple form, which asks only what the selected
 * products require.
 */
const ONE_PAGE_ROLES: readonly UserRole[] = ["Customer"];
const SIMPLE_FORM_ROLES: readonly UserRole[] = ["Customer"];
const STAFF_ROLES: readonly UserRole[] = ["Admin", "Requester", "Manager", "Sales", "Reviewer", "Partner"];

export function onboardingLayoutFor(roles: readonly UserRole[] = []) {
  const prefersStepByStep = roles.some((r) => STAFF_ROLES.includes(r));
  return {
    onePage: !prefersStepByStep && roles.some((r) => ONE_PAGE_ROLES.includes(r)),
    simple: !prefersStepByStep && roles.some((r) => SIMPLE_FORM_ROLES.includes(r)),
  };
}

/** Each product's icon on the product cards; an unknown product gets the package. */
export const PRODUCT_ICONS: Record<string, IconName> = {
  "smart-web-pay": "creditCard",
  "entervo-connect": "layers",
  "smart-validation": "check",
  "mobility-connect": "mapPin",
  "smart-select": "grid",
  "smart-tenant": "building",
  "e-receipt": "fileText",
};
export const productIcon = (id: string): IconName => PRODUCT_ICONS[id] ?? "package";

/** "99+" past 99, so a count fits its badge. */
export const badgeCount = (n: number) => (n > 99 ? "99+" : String(n));
