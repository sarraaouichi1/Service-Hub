// Route definitions. Kept separate from the router instance so the tree can
// be imported (by tests, or a render harness) without creating browser history.
import type { StatusFilter } from "./data/roleFocus";
import {
  createRootRoute,
  createRoute,
  redirect,
} from "@tanstack/react-router";

import type { ProjectStatus, RouteStaticData } from "./types";
import { WIZARD_STEPS } from "./data/wizardSteps";
import { getSession } from "./api";
import { prepareFor } from "./queryClient";
import { RootLayout } from "./components/RootLayout";
import { LoginView } from "./modules/auth/LoginView";
import { LandingHub } from "./modules/landing/LandingHub";
import { OnboardingLayout } from "./modules/onboarding/OnboardingLayout";
import { DashboardView } from "./modules/onboarding/views/DashboardView";
import { ProjectsView } from "./modules/onboarding/views/ProjectsView";
import { WizardView } from "./modules/onboarding/views/WizardView";
import { ReviewQueueView } from "./modules/onboarding/views/ReviewQueueView";
import { ApprovedView } from "./modules/onboarding/views/ApprovedView";
import { AdminTemplates } from "./modules/onboarding/admin/AdminTemplates";
import { AdminRules } from "./modules/onboarding/admin/AdminRules";
import { AdminUsers } from "./modules/onboarding/admin/AdminUsers";
import { AdminSettings } from "./modules/onboarding/admin/AdminSettings";
import { AdminNotifications } from "./modules/onboarding/admin/AdminNotifications";
import { AuditLogView } from "./modules/onboarding/admin/AuditLogView";
import { MyActivityView } from "./modules/onboarding/inbox/MyActivityView";
import { NotificationsView } from "./modules/onboarding/inbox/NotificationsView";
import { InstallationsView } from "./modules/onboarding/installations/InstallationsView";
import { InstallationDetailView } from "./modules/onboarding/installations/InstallationDetailView";
import { InstallationChangeView } from "./modules/onboarding/installations/InstallationChangeView";
import { CancellationsView } from "./modules/onboarding/cancellations/CancellationsView";
import { AccountSettingsView } from "./modules/onboarding/views/settings/AccountSettingsView";
import { PrivacySecurityView } from "./modules/onboarding/views/settings/PrivacySecurityView";
import { NotificationPreferencesView } from "./modules/onboarding/views/settings/NotificationPreferencesView";
import { PatchLayout } from "./modules/patch/PatchLayout";
import { PatchDashboardView } from "./modules/patch/views/PatchDashboardView";
import { PatchBulletinsView } from "./modules/patch/views/PatchBulletinsView";
import { PatchScheduleView } from "./modules/patch/views/PatchScheduleView";
import { PatchProcessView } from "./modules/patch/views/PatchProcessView";
import { PatchSystemsView } from "./modules/patch/views/PatchSystemsView";
import { ActivateView, ResetPasswordView } from "./modules/auth/ActivateView";
import { OnePageOnboardingView } from "./modules/onboarding/views/OnePageOnboardingView";
import { ProjectDetailView } from "./modules/onboarding/requests/ProjectDetailView";
import { ResubmitView } from "./modules/onboarding/requests/ResubmitView";
import { DraftsView } from "./modules/onboarding/views/DraftsView";
import { PatchAutomoxView } from "./modules/patch/views/PatchAutomoxView";
import { PatchServiceTiersView } from "./modules/patch/views/PatchServiceTiersView";
import { PatchTicketCreateView } from "./modules/patch/views/PatchTicketCreateView";
import { StyleGuideView } from "./modules/design-system/StyleGuideView";

const LAST_WIZARD_STEP = WIZARD_STEPS.length - 1;

const PROJECT_STATUSES: (ProjectStatus | "all")[] = [
  "all", "draft", "progress", "review", "sales-approval", "approved", "onboarded",
  "changes-requested", "rejected", "withdrawn",
];

const rootRoute = createRootRoute({ component: RootLayout });

/**
 * Everything except the login screen needs a session, and the session is put
 * into route context so layouts can read the signed-in user without asking for
 * it again. This gates navigation, not data — it is an identity check, and once
 * there is a real backend the server has to enforce access for itself.
 */
async function requireSession() {
  const session = await getSession();
  if (!session) throw redirect({ to: "/login" });
  // The first screen after sign-in or a reload waits for its figures, so no
  // count starts at zero, or at the previous account's, and jumps later.
  await prepareFor(session.user);
  return { session };
}

// ─── Sign in ────────────────────────────────────────────────────────────────
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "login",
  beforeLoad: async () => {
    if (await getSession()) throw redirect({ to: "/" });
  },
  component: LoginView,
  staticData: { title: "Sign in" } satisfies RouteStaticData,
});

// ─── Invitation links ───────────────────────────────────────────────────────
// Public: the token in the link is the credential.
const activateRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "activate",
  component: ActivateView,
  staticData: { title: "Activate account" } satisfies RouteStaticData,
  validateSearch: (search: Record<string, unknown>) => ({
    token: typeof search.token === "string" ? search.token : undefined,
  }),
});

// Public too: an administrator's password reset link.
const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "reset-password",
  component: ResetPasswordView,
  staticData: { title: "Choose a new password" } satisfies RouteStaticData,
  validateSearch: (search: Record<string, unknown>) => ({
    token: typeof search.token === "string" ? search.token : undefined,
  }),
});

// ─── Landing hub ────────────────────────────────────────────────────────────
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: requireSession,
  component: LandingHub,
});

// ─── Design system style guide ──────────────────────────────────────────────
const styleGuideRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "design-system",
  beforeLoad: requireSession,
  component: StyleGuideView,
  staticData: { title: "Design system" } satisfies RouteStaticData,
});

// ─── Onboarding module ──────────────────────────────────────────────────────
const onboardingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "onboarding",
  beforeLoad: requireSession,
  component: OnboardingLayout,
});

const onboardingIndexRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/onboarding/dashboard" });
  },
});

const dashboardRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "dashboard",
  component: DashboardView,
  staticData: { title: "Dashboard" } satisfies RouteStaticData,
});

/**
 * The projects list keeps its filter and search text in the URL, so a filtered
 * view can be bookmarked, shared, and restored by the back button.
 */
const projectsRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "projects",
  component: ProjectsView,
  staticData: { title: "All Projects" } satisfies RouteStaticData,
  validateSearch: (search: Record<string, unknown>) => {
    const status = search.status as StatusFilter | undefined;
    return {
      status: status && (PROJECT_STATUSES.includes(status as ProjectStatus) || status === "released") ? status : ("all" as StatusFilter),
      q: typeof search.q === "string" && search.q !== "" ? search.q : undefined,
    };
  },
});

/** The whole onboarding request on one page — how customers and DevOps file one. */
const onePageRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "request",
  component: OnePageOnboardingView,
  staticData: { title: "New onboarding request" } satisfies RouteStaticData,
});

/** Everything the signed-in person is still filling in. */
const draftsRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "drafts",
  component: DraftsView,
  staticData: { title: "Projects — My drafts" } satisfies RouteStaticData,
});

/** The person's own timeline: what they did, and what happened to their requests. */
const activityRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "activity",
  component: MyActivityView,
  staticData: { title: "Projects — My activity" } satisfies RouteStaticData,
});

/** Every notification the person has had, filtered and marked read or unread. */
const notificationsRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "notifications",
  component: NotificationsView,
  staticData: { title: "Projects — Notifications" } satisfies RouteStaticData,
});

/** One request: where it stands, what happens next, its history and comments. */
const projectDetailRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "projects/$id",
  component: ProjectDetailView,
  staticData: { title: "Projects — Request" } satisfies RouteStaticData,
  // Absent, the page picks: the configuration for whoever deploys, the overview for everyone else.
  validateSearch: (search: Record<string, unknown>): { tab?: "overview" | "configuration" } => ({
    tab: search.tab === "overview" || search.tab === "configuration" ? search.tab : undefined,
  }),
});

/** A request sent back for changes, corrected and sent on again. */
const projectResubmitRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "projects/$id/resubmit",
  component: ResubmitView,
  staticData: { title: "Projects — Make changes" } satisfies RouteStaticData,
});

/** The configuration used to have a page of its own; old links land on its tab now. */
const projectConfigurationRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "projects/$id/configuration",
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/onboarding/projects/$id", params: { id: params.id }, search: { tab: "configuration" }, replace: true });
  },
});

const installationsRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "installations",
  component: InstallationsView,
  staticData: { title: "Installations" } satisfies RouteStaticData,
});

const installationRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "installations/$id",
  component: InstallationDetailView,
  staticData: { title: "Installations — Installation" } satisfies RouteStaticData,
});

const cancellationsRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "cancellations",
  component: CancellationsView,
  staticData: { title: "Cancellations" } satisfies RouteStaticData,
});

/** `focus` opens the form at a section: products, cells or facilities. */
const installationChangeRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "installations/$id/change",
  component: InstallationChangeView,
  // `fromDraft`: a draft for this live operator, carried over into the change.
  validateSearch: (search: Record<string, unknown>): { focus?: string; fromDraft?: number } => ({
    focus: typeof search.focus === "string" ? search.focus : undefined,
    fromDraft: typeof search.fromDraft === "number" || (typeof search.fromDraft === "string" && /^\d+$/.test(search.fromDraft)) ? Number(search.fromDraft) : undefined,
  }),
  staticData: { title: "Installations — Request a change" } satisfies RouteStaticData,
});

const wizardIndexRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "wizard",
  beforeLoad: () => {
    throw redirect({ to: "/onboarding/wizard/$step", params: { step: "0" }, search: { project: undefined } });
  },
});

/** `step` is the wizard position; `project` names the project being edited. */
const wizardRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "wizard/$step",
  component: WizardView,
  // Normalise out-of-range steps so the URL always names a real step rather
  // than rendering a clamped view behind a bogus address.
  beforeLoad: ({ params, search }) => {
    const parsed = Number(params.step);
    const step = Math.min(Math.max(Number.isFinite(parsed) ? Math.trunc(parsed) : 0, 0), LAST_WIZARD_STEP);
    if (String(step) !== params.step) {
      throw redirect({ to: "/onboarding/wizard/$step", params: { step: String(step) }, search });
    }
  },
  staticData: { title: "Onboarding" } satisfies RouteStaticData,
  validateSearch: (search: Record<string, unknown>) => {
    const project = Number(search.project);
    return { project: Number.isFinite(project) && project > 0 ? project : undefined };
  },
});

const reviewQueueRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "review-queue",
  component: ReviewQueueView,
  staticData: { title: "Delivery Check" } satisfies RouteStaticData,
});

const approvedRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "approved",
  component: ApprovedView,
  staticData: { title: "Ready for deployment" } satisfies RouteStaticData,
});

const adminTemplatesRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "admin/templates",
  component: AdminTemplates,
  staticData: { title: "Admin — Countries" } satisfies RouteStaticData,
});

const adminRulesRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "admin/rules",
  component: AdminRules,
  staticData: { title: "Admin — Validation Rules" } satisfies RouteStaticData,
});

const adminUsersRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "admin/users",
  component: AdminUsers,
  staticData: { title: "Admin — User Management" } satisfies RouteStaticData,
});

const adminSettingsRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "admin/settings",
  component: AdminSettings,
  staticData: { title: "Admin — Platform Settings" } satisfies RouteStaticData,
});

const adminAuditRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "admin/audit",
  component: AuditLogView,
  staticData: { title: "Admin — Audit log" } satisfies RouteStaticData,
});

const adminNotificationsRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "admin/notifications",
  component: AdminNotifications,
  staticData: { title: "Admin — Email and Teams" } satisfies RouteStaticData,
});

const accountSettingsRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "settings/account",
  component: AccountSettingsView,
  staticData: { title: "Account Settings" } satisfies RouteStaticData,
});

const privacySecurityRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "settings/privacy",
  component: PrivacySecurityView,
  staticData: { title: "Privacy & Security" } satisfies RouteStaticData,
});

const notificationPreferencesRoute = createRoute({
  getParentRoute: () => onboardingRoute,
  path: "settings/notifications",
  component: NotificationPreferencesView,
  staticData: { title: "Notification Preferences" } satisfies RouteStaticData,
});

// ─── Patch module ───────────────────────────────────────────────────────────
const patchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "patch",
  // Patch Management can be switched off for a deployment; then nobody holds patch:read.
  beforeLoad: async () => {
    const { session } = await requireSession();
    if (!session.user.permissions.includes("patch:read")) throw redirect({ to: "/" });
    return { session };
  },
  component: PatchLayout,
});

const patchIndexRoute = createRoute({
  getParentRoute: () => patchRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/patch/dashboard" });
  },
});

const patchDashboardRoute = createRoute({
  getParentRoute: () => patchRoute,
  path: "dashboard",
  component: () => <PatchDashboardView />,
  staticData: { title: "Patch Dashboard" } satisfies RouteStaticData,
});

const patchProcessRoute = createRoute({
  getParentRoute: () => patchRoute,
  path: "process",
  component: PatchProcessView,
  staticData: { title: "6-Step Patching Process" } satisfies RouteStaticData,
});

const patchSystemsRoute = createRoute({
  getParentRoute: () => patchRoute,
  path: "systems",
  component: PatchSystemsView,
  staticData: { title: "Supported Systems & Updates" } satisfies RouteStaticData,
});

const patchAutomoxRoute = createRoute({
  getParentRoute: () => patchRoute,
  path: "automox",
  component: PatchAutomoxView,
  staticData: { title: "Automox Cloud Engine" } satisfies RouteStaticData,
});

const patchTiersRoute = createRoute({
  getParentRoute: () => patchRoute,
  path: "tiers",
  component: PatchServiceTiersView,
  staticData: { title: "Service Tiers" } satisfies RouteStaticData,
});

const patchBulletinsRoute = createRoute({
  getParentRoute: () => patchRoute,
  path: "bulletins",
  component: PatchBulletinsView,
  staticData: { title: "Patch Bulletins" } satisfies RouteStaticData,
});

const patchScheduleRoute = createRoute({
  getParentRoute: () => patchRoute,
  path: "schedule",
  component: PatchScheduleView,
  staticData: { title: "Patch Schedule" } satisfies RouteStaticData,
});

const patchBasicRoute = createRoute({
  getParentRoute: () => patchRoute,
  path: "services/basic",
  component: () => <PatchDashboardView />,
  staticData: { title: "Basic Service" } satisfies RouteStaticData,
});


const patchTicketCreateRoute = createRoute({
  getParentRoute: () => patchRoute,
  path: "tickets/new",
  component: PatchTicketCreateView,
  staticData: { title: "New Patch Ticket" } satisfies RouteStaticData,
});

const patchPremiumRoute = createRoute({
  getParentRoute: () => patchRoute,
  path: "services/premium",
  component: () => <PatchDashboardView />,
  staticData: { title: "Premium Service" } satisfies RouteStaticData,
});

export const routeTree = rootRoute.addChildren([
  loginRoute,
  activateRoute,
  resetPasswordRoute,
  indexRoute,
  styleGuideRoute,
  onboardingRoute.addChildren([
    onboardingIndexRoute,
    dashboardRoute,
    projectsRoute,
    projectConfigurationRoute,
    projectDetailRoute,
    projectResubmitRoute,
    draftsRoute,
    activityRoute,
    notificationsRoute,
    onePageRoute,
    wizardIndexRoute,
    wizardRoute,
    reviewQueueRoute,
    approvedRoute,
    adminTemplatesRoute,
    adminRulesRoute,
    adminUsersRoute,
    adminSettingsRoute,
    adminNotificationsRoute,
    adminAuditRoute,
    installationsRoute,
    installationRoute,
    installationChangeRoute,
    cancellationsRoute,
    accountSettingsRoute,
    privacySecurityRoute,
    notificationPreferencesRoute,
  ]),
  patchRoute.addChildren([
    patchIndexRoute,
    patchDashboardRoute,
    patchProcessRoute,
    patchSystemsRoute,
    patchAutomoxRoute,
    patchTiersRoute,
    patchBulletinsRoute,
    patchScheduleRoute,
    patchBasicRoute,
    patchPremiumRoute,
    patchTicketCreateRoute,
  ]),
]);

