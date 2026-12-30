import type {
  CancellationTask, CancellationView,
  AppNotification, AuditEntry, CountryTemplate, OnboardingForm, PatchBulletin,
  PatchServiceTier, PatchStage, PlatformConfig, ProductDefinition, Project, Psp,
  TemplateDraft, ValidationRule, AuthUser, UserRole, ProjectsView,
  AccountManager, AccountManagerInput, OutboundMessage, ProjectEvent, LifecycleAction, DraftSummary, ImportNote, AttachmentInfo,
  Handover, HandoverView,
  ActivityEntry, ActivityGroup, ActivityScope, ActivitySummary, NotificationCategory, NotificationCounts, NotificationView,
} from "@service-hub/shared";
import { request } from "./http";

/**
 * Every resource the app reads or writes, as thin calls over the API.
 *
 * Nothing here caches, retries or tracks loading — that is TanStack Query's job,
 * one layer up in `src/queries`. Keeping these as plain functions means they
 * stay usable outside React (a route loader, a test) and that swapping the
 * fetching library later touches one folder.
 */

// ─── Projects ───────────────────────────────────────────────────────────────
export const listProjects = () =>
  request<{ projects: Project[] }>("/projects").then((r) => r.projects);

export const getProject = (id: number) =>
  request<{ project: Project }>(`/projects/${id}`).then((r) => r.project);

/** A project's submitted configuration, credentials stripped. Null for projects from before v1.1. */
export interface ProjectConfigurationResponse {
  configuration: OnboardingForm | null;
  secretsOnFile: string[];
  submittedAt: string;
}

export const getProjectConfiguration = (id: number) =>
  request<ProjectConfigurationResponse>(`/projects/${id}/configuration`);

/** `contractDate` is Sales' to confirm when releasing; it is stored in the configuration. */
export type ProjectPatch = Partial<Project> & { contractDate?: string; handover?: Handover };
export const updateProject = (id: number, patch: ProjectPatch) =>
  request<{ project: Project }>(`/projects/${id}`, {
    method: "PATCH", body: JSON.stringify(patch),
  }).then((r) => r.project);

/** The signed-in person's saved All Projects view; null when they never saved one. */
export const getProjectsView = () =>
  request<{ view: ProjectsView | null }>("/me/projects-view").then((r) => r.view);

export const saveProjectsView = (view: ProjectsView) =>
  request<{ view: ProjectsView }>("/me/projects-view", { method: "PUT", body: JSON.stringify({ view }) }).then((r) => r.view);

export const resetProjectsView = () => request<void>("/me/projects-view", { method: "DELETE" });

/**
 * `key` names this one submission: sent again with the same key — a double
 * click, a retry — the server returns the request it already made.
 */
export const submitDraft = (draft: OnboardingForm, key?: string, draftId?: number | null) =>
  request<{ project: Project }>(`/projects/submit${draftId ? `?draft=${draftId}` : ""}`, {
    method: "POST", body: JSON.stringify(draft), headers: key ? { "idempotency-key": key } : undefined,
  }).then((r) => r.project);

/** What is on record for an operator ID, checked before submitting a new onboarding. */
export interface DuplicateReport {
  installations: { id: number; name: string; customer: string; country: string; onboardedAt: string; products: string[]; cellComputers: number; facilities: number }[];
  /** Live installations with this ID the caller may not see. */
  otherInstallations: number;
  requests: { id: number; name: string; status: string; products: string[] }[];
  otherRequests: number;
}
export const checkDuplicates = (opId: string) =>
  request<DuplicateReport>(`/onboarding/duplicates?opId=${encodeURIComponent(opId)}`);

// ─── Files that go with a request ──────────────────────────────────────────
export type AttachmentOwner = { draftId: number } | { projectId: number };
const ownerPath = (o: AttachmentOwner) => ("draftId" in o ? `/drafts/${o.draftId}` : `/projects/${o.projectId}`);
export const listAttachments = (owner: AttachmentOwner) =>
  request<{ attachments: AttachmentInfo[]; canUpload?: boolean }>(`${ownerPath(owner)}/attachments`);
export const uploadAttachment = ({ owner, ...body }: { owner: AttachmentOwner; kind: string; name: string; data: string }) =>
  request<{ attachment: AttachmentInfo }>(`${ownerPath(owner)}/attachments`, { method: "POST", body: JSON.stringify(body) }).then((r) => r.attachment);
export const deleteAttachment = (id: number) => request<void>(`/attachments/${id}`, { method: "DELETE" });
/** Same-origin, so the session cookie goes with a plain link. */
export const attachmentUrl = (id: number) => `/api/attachments/${id}`;

// ─── A request's life after submission ──────────────────────────────────────
export const listProjectEvents = (id: number) =>
  request<{ events: ProjectEvent[] }>(`/projects/${id}/events`).then((r) => r.events);

export const addProjectComment = ({ id, message }: { id: number; message: string }) =>
  request<{ event: ProjectEvent }>(`/projects/${id}/comments`, { method: "POST", body: JSON.stringify({ message }) }).then((r) => r.event);

export interface ProjectActionInput {
  id: number;
  action: Exclude<LifecycleAction, "resubmit">;
  message?: string;
  sections?: string[];
  version?: number;
}
export const projectAction = ({ id, action, ...body }: ProjectActionInput) =>
  request<{ project: Project }>(`/projects/${id}/actions/${action}`, { method: "POST", body: JSON.stringify(body) }).then((r) => r.project);

export const resubmitProject = ({ id, ...body }: { id: number; configuration: OnboardingForm; message?: string; version?: number }) =>
  request<{ project: Project }>(`/projects/${id}/resubmit`, { method: "POST", body: JSON.stringify(body) }).then((r) => r.project);

// ─── The signed-in person's working draft ───────────────────────────────────
/**
 * Credentials are never returned — `secretsOnFile` names the ones held so the
 * wizard can say "stored" instead of showing an empty box.
 */
export interface OpenedDraft {
  id: number;
  draft: OnboardingForm | null;
  secretsOnFile: string[];
  /** The Excel sheet it was imported from, if any. */
  origin: string;
  updatedAt: string;
}

// A person's drafts: several at once, each saved by its id.
export const listDrafts = () => request<{ drafts: DraftSummary[]; limit: number }>("/drafts");
export const createDraft = (draft: OnboardingForm) =>
  request<OpenedDraft>("/drafts", { method: "POST", body: JSON.stringify(draft) });
export const getDraftById = (id: number) => request<OpenedDraft>(`/drafts/${id}`);
export const saveDraftById = (id: number, draft: OnboardingForm) =>
  request<OpenedDraft>(`/drafts/${id}`, { method: "PUT", body: JSON.stringify(draft) });
export const deleteDraftById = (id: number) => request<void>(`/drafts/${id}`, { method: "DELETE" });

/** What reading the onboarding sheets found; with `create`, also the draft made from them. */
export interface SheetImportResult {
  sheets: ({ file: string; error: string } | { file: string; template: string; title: string; version: string; filled: number; notes: ImportNote[] })[];
  notes: ImportNote[];
  draft: { title: string; products: string[]; opId: string; country: string; cellComputers: number; facilities: number; filled: number };
  created?: OpenedDraft;
}
export const importSheets = (body: { files: { name: string; data: string }[]; create?: boolean }) =>
  request<SheetImportResult>("/drafts/import", { method: "POST", body: JSON.stringify(body) });

// ─── Reference data ─────────────────────────────────────────────────────────
export const listProducts = () =>
  request<{ products: ProductDefinition[] }>("/catalog/products").then((r) => r.products);

export const listPsps = () =>
  request<{ psps: Psp[] }>("/catalog/psps").then((r) => r.psps);

// ─── Patch management ───────────────────────────────────────────────────────
export const listBulletins = () =>
  request<{ bulletins: PatchBulletin[] }>("/patch/bulletins").then((r) => r.bulletins);

export const listPatchStages = () =>
  request<{ stages: PatchStage[] }>("/patch/stages").then((r) => r.stages);

export const listServiceTiers = () =>
  request<{ tiers: PatchServiceTier[] }>("/patch/tiers").then((r) => r.tiers);

export const createPatchInquiry = (inquiry: {
  userName?: string;
  userEmail?: string;
  company?: string;
  message: string;
}) =>
  request<{ ok: boolean; message: string; inquiry: unknown }>("/patch/inquiries", {
    method: "POST",
    body: JSON.stringify(inquiry),
  });

export interface PatchTicketInput {
  carparkName: string;
  customerAccount?: string;
  contactName?: string;
  contactEmail: string;
  contactPhone?: string;
  cpqOrderNumber?: string;
  contractNumber?: string;
  numberOfDevices: number;
  entervoVersion: string;
  operatingSystem: string;
  ipAddress1: string;
  ipAddress2?: string;
  ipAddress3?: string;
  remoteAccess?: string;
  priority?: string;
  urgency?: string;
  category?: string;
  subCategory?: string;
  notes?: string;
}

/** A stored ticket: what was submitted, plus the number and time the server gave it. */
export type PatchTicketRecord = PatchTicketInput & { id: number; ticketNumber: string; createdAt: string };

export const createPatchTicket = (data: PatchTicketInput) =>
  request<{ ok: boolean; ticket: PatchTicketRecord; message: string }>("/patch/tickets", {
    method: "POST",
    body: JSON.stringify(data),
  });

export const listPatchTickets = () =>
  request<{ tickets: PatchTicketRecord[] }>("/patch/tickets").then((r) => r.tickets);

// ─── Country templates ──────────────────────────────────────────────────────
export const listTemplates = () =>
  request<{ templates: CountryTemplate[] }>("/templates").then((r) => r.templates);

export const createTemplate = (draft: TemplateDraft) =>
  request<{ template: CountryTemplate }>("/templates", {
    method: "POST", body: JSON.stringify(draft),
  }).then((r) => r.template);

export const updateTemplate = (id: number, patch: Partial<TemplateDraft>) =>
  request<{ template: CountryTemplate }>(`/templates/${id}`, {
    method: "PATCH", body: JSON.stringify(patch),
  }).then((r) => r.template);

export const deleteTemplate = (id: number) =>
  request<void>(`/templates/${id}`, { method: "DELETE" });

// ─── Validation rules ───────────────────────────────────────────────────────
export const listRules = () =>
  request<{ rules: ValidationRule[] }>("/rules").then((r) => r.rules);

export const listRuleEnforcement = () =>
  request<{ rules: ValidationRule[] }>("/rules/enforcement").then((r) => r.rules);

export const updateRule = (id: number, patch: { active?: boolean; severity?: "error" | "warning" }) =>
  request<{ rule: ValidationRule }>(`/rules/${id}`, {
    method: "PATCH", body: JSON.stringify(patch),
  }).then((r) => r.rule);

// ─── Platform settings ─────────────────────────────────────────────────────
export const getPlatformConfig = () =>
  request<{ settings?: PlatformConfig; config?: PlatformConfig }>("/settings").then((r) => (r.settings ?? r.config)!);

export const updatePlatformConfig = (patch: Partial<PlatformConfig>) =>
  request<{ settings?: PlatformConfig; config?: PlatformConfig }>("/settings", {
    method: "PATCH", body: JSON.stringify(patch),
  }).then((r) => (r.settings ?? r.config)!);

export const getSettings = getPlatformConfig;
export const updateSettings = updatePlatformConfig;

/** The query string for a list's filters; empty values are left out. */
const queryString = (filters: object) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value !== undefined && value !== "") params.set(key, String(value));
  const query = params.toString();
  return query ? `?${query}` : "";
};

/** Narrows the audit trail; every field is optional. `before` pages back from an entry's id. */
export interface AuditFilters {
  q?: string; area?: string; role?: string; actor?: string; project?: number;
  from?: string; to?: string; before?: number; limit?: number;
}

export const listAuditLog = (filters: AuditFilters = {}) =>
  request<{ entries: AuditEntry[]; more: boolean }>(`/audit-log${queryString(filters)}`);

// ─── The person's own sessions and sign-ins ───────────────────────────────
export interface MySession { id: string; createdAt: string; expiresAt: string; device: string; current: boolean }
export interface MySignIn { id: number; at: string; ok: boolean; ip: string }

export const listMySessions = () => request<{ sessions: MySession[] }>("/auth/sessions").then((r) => r.sessions);
export const endSession = (id: string) => request<void>(`/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
export const endOtherSessions = () => request<{ ended: number }>("/auth/sessions/end-others", { method: "POST" });
export const listMySignIns = () => request<{ signIns: MySignIn[] }>("/auth/sign-ins").then((r) => r.signIns);

// ─── e-receipt credentials ───────────────────────────────────────────────
export const getHandover = (id: number) =>
  request<{ handover: HandoverView | null }>(`/projects/${id}/handover`).then((r) => r.handover);
/** The client secret itself; the server records each time it is shown. */
export const revealHandoverSecret = (id: number) =>
  request<{ clientSecret: string }>(`/projects/${id}/handover/reveal`, { method: "POST" }).then((r) => r.clientSecret);
export const updateHandover = (id: number, body: { tenantName: string; clientId: string; clientSecret?: string }) =>
  request<{ changed: boolean }>(`/projects/${id}/handover`, { method: "PUT", body: JSON.stringify(body) });

// ─── Notifications and My activity ───────────────────────────────────────
/** Narrows the person's notifications. `before` pages back from a notification's id. */
export interface NotificationFilters {
  view?: NotificationView; category?: NotificationCategory; q?: string; project?: number;
  from?: string; to?: string; before?: number; limit?: number;
}
export interface NotificationPage { notifications: AppNotification[]; more: boolean; counts: NotificationCounts }

export const listNotifications = (filters: NotificationFilters = {}) =>
  request<NotificationPage>(`/notifications${queryString(filters)}`);

/** Marks the named notifications, or all of them, read or unread. */
export const markNotifications = (body: { ids?: number[]; all?: boolean; read: boolean }) =>
  request<{ changed: number; counts: NotificationCounts }>("/notifications/mark", { method: "POST", body: JSON.stringify(body) });

export interface ActivityFilters {
  scope?: ActivityScope; group?: ActivityGroup; q?: string;
  from?: string; to?: string; before?: number; limit?: number;
}
/** `summary` comes with the first page only. */
export interface ActivityPage { entries: ActivityEntry[]; more: boolean; summary: ActivitySummary | null }

export const listActivity = (filters: ActivityFilters = {}) =>
  request<ActivityPage>(`/activity${queryString(filters)}`);

// ─── User management ───────────────────────────────────────────────────────
export const listUsers = () =>
  request<{ users: AuthUser[] }>("/users").then((r) => r.users);

/** A one-time link the new person uses to choose a password. Prefix it with the app's origin. */
export interface Invitation { activationPath: string; expiresAt: string }

export const createUser = (user: { email: string; name: string; partner?: string; roles: UserRole[]; password?: string; countries?: string[]; allCountries?: boolean }) =>
  request<{ user: AuthUser; invitation: Invitation | null }>("/users", { method: "POST", body: JSON.stringify(user) });

export const issueActivationLink = (id: string) =>
  request<{ invitation: Invitation }>(`/users/${id}/activation-link`, { method: "POST" }).then((r) => r.invitation);

/** A one-time link for an active account whose owner lost the password; valid 24 hours. */
export const issuePasswordResetLink = (id: string) =>
  request<{ invitation: Invitation }>(`/users/${id}/password-reset-link`, { method: "POST" }).then((r) => r.invitation);

// ─── Password reset (public) ───────────────────────────────────────────────
export const getPasswordReset = (token: string) =>
  request<{ email: string; name: string }>(`/auth/password-reset?token=${encodeURIComponent(token)}`);

export const resetPassword = (token: string, password: string) =>
  request<{ email: string }>("/auth/password-reset", { method: "POST", body: JSON.stringify({ token, password }) });

// ─── Account activation (public) ───────────────────────────────────────────
export const getActivation = (token: string) =>
  request<{ email: string; name: string }>(`/auth/activation?token=${encodeURIComponent(token)}`);

export const activateAccount = (token: string, password: string) =>
  request<{ email: string }>("/auth/activate", { method: "POST", body: JSON.stringify({ token, password }) });

export const updateUser = (id: string, patch: { name?: string; partner?: string; status?: string; roles?: UserRole[]; countries?: string[]; allCountries?: boolean }) =>
  request<{ user: AuthUser }>(`/users/${id}`, { method: "PATCH", body: JSON.stringify(patch) }).then((r) => r.user);

export const deleteUser = (id: string) =>
  request<void>(`/users/${id}`, { method: "DELETE" });

// ─── Account Managers ───────────────────────────────────────────────────────
export const listAccountManagers = () =>
  request<{ accountManagers: AccountManager[]; partners: string[] }>("/account-managers");

export const saveAccountManager = (input: AccountManagerInput) =>
  request<{ accountManager: AccountManager }>("/account-managers", { method: "PUT", body: JSON.stringify(input) })
    .then((r) => r.accountManager);

export const deleteAccountManager = (id: number) =>
  request<void>(`/account-managers/${id}`, { method: "DELETE" });

// ─── Email and Teams delivery ───────────────────────────────────────────────
export interface MessagingStatus {
  email: { connected: boolean; server: string | null; from: string; authenticated: boolean };
  teams: { connected: boolean; source: "environment" | "hub" | null };
  appUrl: string;
}
export const getMessagingStatus = () => request<MessagingStatus>("/messaging/status");

export const saveTeamsWebhook = (webhookUrl: string) =>
  request<{ teams: MessagingStatus["teams"] }>("/messaging/teams", { method: "PUT", body: JSON.stringify({ webhookUrl }) });

export const sendTestEmail = (to: string) =>
  request<{ message: OutboundMessage }>("/messaging/test-email", { method: "POST", body: JSON.stringify({ to }) }).then((r) => r.message);

export const sendTestTeams = () =>
  request<{ message: OutboundMessage }>("/messaging/test-teams", { method: "POST" }).then((r) => r.message);

export const listMessages = () =>
  request<{ messages: OutboundMessage[] }>("/messaging/messages").then((r) => r.messages);

export const getMessage = (id: number) =>
  request<{ message: OutboundMessage & { html: string; payload: unknown } }>(`/messaging/messages/${id}`).then((r) => r.message);

export const clearMessages = () => request<void>("/messaging/messages", { method: "DELETE" });

/** Same-origin, so a plain link downloads it with the session cookie. */
export const messageEmlUrl = (id: number) => `/api/messaging/messages/${id}/eml`;

// ─── Installations: what customers have, and changes to it ──────────────────
export interface InstallationSummary {
  id: number;
  name: string;
  country: string;
  status: string;
  customer: { id: number; name: string; partner: string; operatorId: string | null };
  accountManager: string;
  products: string[];
  cellComputers: number;
  facilities: number;
  openChange: { id: number; status: string } | null;
  lastChangedAt: string;
}

export interface InstallationDetail {
  id: number;
  name: string;
  status: string;
  customer: { id: number; name: string; operatorId: string | null; country: string; partner: string; email: string; phone: string; address: string };
  country: string; lang: string; currency: string; vat: string; version: string; domain: string;
  products: { id: number; product: string; name: string; status: string; salesOrderNumber: string; purchaseNumber: string; contractValidUntil: string; activatedAt: string; removedAt: string | null; projectId: number | null }[];
  cellComputers: { id: number; key: string; name: string; cellId: string; ip: string; port: string; url: string; uiUserId: string; deviceId: string; hostName: string; address: string; passwordOnFile: boolean }[];
  facilities: { id: number; key: string; name: string; city: string; address: string; carparkType: string; timezone: string; inpayEntry: string; inpayPayment: string; services: string[]; cellComputer: string | null }[];
  payment: { provider: string; methods: string[]; fields: Record<string, string>; credentialsOnFile: string[] } | null;
  accountManager: { name: string; email: string } | null;
  requests: { id: number; kind: string; name: string; status: string; pm: string; changeSummary: string[]; salesOrderNumber: string; createdAt: string; onboardedAt: string | null }[];
  history: { id: number; appliedAt: string; summary: string[]; projectId: number | null; appliedBy: string | null }[];
  /** Only for people who manage customer companies. */
  linkedUsers: { id: string; name: string; email: string; roles: string[] }[] | null;
  createdAt: string;
  updatedAt: string;
}

export const listInstallations = () =>
  request<{ installations: InstallationSummary[] }>("/installations").then((r) => r.installations);

export const getInstallation = (id: number) =>
  request<{ installation: InstallationDetail }>(`/installations/${id}`).then((r) => r.installation);

export const getInstallationConfiguration = (id: number) =>
  request<{ configuration: OnboardingForm; secretsOnFile: string[] }>(`/installations/${id}/configuration`);

export interface ChangeRequestResult { id: number; status: string; changeSummary: string[]; commercial: boolean }
/** `draftId`: the draft this change was made from; its files move to the request and the draft is removed. */
export const requestInstallationChange = ({ id, configuration, draftId }: { id: number; configuration: OnboardingForm; draftId?: number }) =>
  request<{ request: ChangeRequestResult }>(`/installations/${id}/changes`, { method: "POST", body: JSON.stringify({ configuration, draftId }) })
    .then((r) => r.request);

export const linkCustomerUser = ({ customerId, email }: { customerId: number; email: string }) =>
  request<{ user: { id: string; name: string; email: string } }>(`/customers/${customerId}/users`, { method: "POST", body: JSON.stringify({ email }) });

export const unlinkCustomerUser = ({ customerId, userId }: { customerId: number; userId: string }) =>
  request<void>(`/customers/${customerId}/users/${userId}`, { method: "DELETE" });

// ─── Cancellations (shared/cancellations.ts) ───────────────────────────────
export const listCancellations = (state: "open" | "closed" | "all" = "open") =>
  request<{ cancellations: CancellationView[]; today: string }>(`/cancellations?state=${state}`);

export const installationCancellations = (installationId: number) =>
  request<{ cancellations: CancellationView[]; today: string }>(`/installations/${installationId}/cancellations`);

export const recordCancellation = ({ installationId, ...body }: { installationId: number; products: string[]; endsOn: string; reference: string; note?: string }) =>
  request<{ cancellation: CancellationView }>(`/installations/${installationId}/cancellations`, { method: "POST", body: JSON.stringify(body) }).then((r) => r.cancellation);

export const withdrawCancellation = ({ id, reason }: { id: number; reason: string }) =>
  request<{ cancellation: CancellationView }>(`/cancellations/${id}/withdraw`, { method: "POST", body: JSON.stringify({ reason }) }).then((r) => r.cancellation);

export const confirmCancellationTask = ({ id, task }: { id: number; task: CancellationTask }) =>
  request<{ cancellation: CancellationView }>(`/cancellations/${id}/${task === "switch-off" ? "deactivation-done" : "invoicing-stopped"}`, { method: "POST", body: "{}" }).then((r) => r.cancellation);

export const cancellationsWaiting = () =>
  request<{ switchOff: number; invoicing: number; upcoming: number; open: number }>("/cancellations/waiting");
