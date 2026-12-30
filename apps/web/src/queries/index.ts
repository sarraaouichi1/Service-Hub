import { useCallback, useMemo, useRef } from "react";
import {
  useInfiniteQuery, useMutation, useQuery, useQueryClient, type UseMutationOptions,
} from "@tanstack/react-query";
import type {
  CountryTemplate, OnboardingForm, PlatformConfig, ProductDefinition, Project,
  AccountManager, AccountManagerInput, OutboundMessage, ProjectsView, TemplateDraft, UserRole,
} from "@service-hub/shared";
import { parseProducts } from "@service-hub/shared";
import { blockingRulesFor, createOnboardingSchemas } from "@service-hub/shared";
import { useChangeForm, useDraftSession } from "../components/formMode";
import type { CancellationTask, CancellationView, FormTextKey, OnboardingSchemas, RuleOverrides, ValidationRule } from "@service-hub/shared";
import * as api from "../api";
import { useAuth } from "../modules/auth/useAuth";

/**
 * Server state, cached.
 *
 * These replace the `useState` copies the screens used to keep. That is the
 * whole point: an admin edit is server state, and holding it in a component
 * meant it died the moment the route unmounted. Here a write invalidates the
 * cache and every screen showing that data refreshes.
 *
 * Keys are declared once in `keys` so an invalidation can't miss a query by
 * spelling its key differently.
 */
export const keys = {
  authConfig: ["auth", "config"] as const,
  projects: ["projects"] as const,
  project: (id: number) => ["projects", id] as const,
  /** Under the request's key, so whatever refreshes the request refreshes this. */
  handover: (id: number) => ["projects", id, "handover"] as const,
  projectConfiguration: (id: number) => ["projects", id, "configuration"] as const,
  projectEvents: (id: number) => ["projects", id, "events"] as const,
  projectsView: ["me", "projects-view"] as const,
  accountManagers: ["account-managers"] as const,
  messagingStatus: ["messaging", "status"] as const,
  messages: ["messaging", "messages"] as const,
  installations: ["installations"] as const,
  installation: (id: number) => ["installations", id] as const,
  installationConfiguration: (id: number) => ["installations", id, "configuration"] as const,
  // Every cancellation query starts with "cancellations", so one key refreshes them all.
  cancellations: (state: string) => ["cancellations", state] as const,
  installationCancellations: (id: number) => ["cancellations", "installation", id] as const,
  cancellationsWaiting: ["cancellations", "waiting"] as const,
  message: (id: number) => ["messaging", "messages", id] as const,
  drafts: ["drafts"] as const,
  draftById: (id: number) => ["drafts", id] as const,
  attachments: (owner: api.AttachmentOwner) =>
    ("draftId" in owner ? ["drafts", owner.draftId, "attachments"] : ["projects", owner.projectId, "attachments"]) as readonly unknown[],
  products: ["catalog", "products"] as const,
  psps: ["catalog", "psps"] as const,
  bulletins: ["patch", "bulletins"] as const,
  patchStages: ["patch", "stages"] as const,
  serviceTiers: ["patch", "tiers"] as const,
  templates: ["templates"] as const,
  rules: ["rules"] as const,
  ruleEnforcement: ["rules", "enforcement"] as const,
  settings: ["settings"] as const,
  auditLog: (filters: api.AuditFilters = {}) => ["audit-log", filters] as const,
  mySessions: ["me", "sessions"] as const,
  mySignIns: ["me", "sign-ins"] as const,
  /** Every notification list starts with this, so one invalidation refreshes the bell and the page. */
  notifications: ["notifications"] as const,
  notificationList: (filters: api.NotificationFilters = {}) => ["notifications", filters] as const,
  activity: (filters: api.ActivityFilters = {}) => ["activity", filters] as const,
  users: ["users"] as const,
};

/** Reference data doesn't change while someone is looking at it. */
const REFERENCE = { staleTime: Infinity, gcTime: Infinity };

// ─── Reads ──────────────────────────────────────────────────────────────────
/** Settings the sign-in page needs; they change only with a redeploy. */
export const useAuthConfig = () => useQuery({ queryKey: keys.authConfig, queryFn: api.getAuthConfig, staleTime: Infinity });

export const useProjects = () => useQuery({ queryKey: keys.projects, queryFn: api.listProjects });
export const useProject = (id: number | undefined) =>
  useQuery({
    queryKey: keys.project(id ?? 0),
    queryFn: () => api.getProject(id!),
    enabled: typeof id === "number" && !isNaN(id),
  });
/** The request's history and comments; polled so a reply shows up without a reload. */
export const useProjectEvents = (id: number) =>
  useQuery({ queryKey: keys.projectEvents(id), queryFn: () => api.listProjectEvents(id), enabled: !isNaN(id), refetchInterval: 20_000 });
export const useProjectConfiguration = (id: number) =>
  useQuery({ queryKey: keys.projectConfiguration(id), queryFn: () => api.getProjectConfiguration(id), enabled: !isNaN(id) });
/** Fetched once per visit; the table is the only writer, and it writes through the cache. */
export const useProjectsView = () =>
  useQuery({ queryKey: keys.projectsView, queryFn: api.getProjectsView, staleTime: Infinity });
export const useProducts = () => useQuery({ queryKey: keys.products, queryFn: api.listProducts, ...REFERENCE });
export const usePsps = () => useQuery({ queryKey: keys.psps, queryFn: api.listPsps, ...REFERENCE });
/** `enabled: false` for a caller who may not read bulletins, so it doesn't fetch a 403. */
export const useBulletins = (enabled = true) => useQuery({ queryKey: keys.bulletins, queryFn: api.listBulletins, enabled });
export const usePatchStages = () => useQuery({ queryKey: keys.patchStages, queryFn: api.listPatchStages, ...REFERENCE });
export const useServiceTiers = () => useQuery({ queryKey: keys.serviceTiers, queryFn: api.listServiceTiers, ...REFERENCE });
export const useTemplates = () => useQuery({ queryKey: keys.templates, queryFn: api.listTemplates });
export const useRules = () => useQuery({ queryKey: keys.rules, queryFn: api.listRules });
export const useRuleEnforcement = () =>
  useQuery({ queryKey: keys.ruleEnforcement, queryFn: api.listRuleEnforcement });

/**
 * The wizard's schemas, built against the rules as an administrator has them
 * configured. Falls back to the registry's defaults until the flags arrive, so
 * the form is never unvalidated — only, briefly, validated as shipped.
 */
export function useOnboardingSchemas(session?: { secretsOnFile: readonly string[] }): OnboardingSchemas {
  const enforcement = useRuleEnforcement();
  const rules = enforcement.data;
  // Required credentials are checked in the wizard too; ones the server
  // already holds count as given, since the browser is never sent them.
  const change = useChangeForm();
  // The provider that owns the draft passes its own session; it isn't inside itself.
  const fromContext = useDraftSession();
  const draftSecrets = (session ?? fromContext)?.secretsOnFile;
  const secretsOnFile = change ? change.secretsOnFile : draftSecrets;
  const { can } = useAuth();
  // A change request has no Delivery Check of its own: Sales confirms it in the queue.
  const requireDeliveryCheck = !change && can("project:delivery-check");
  return useMemo(() => schemasFor(rules, secretsOnFile ?? [], requireDeliveryCheck), [rules, secretsOnFile, requireDeliveryCheck]);
}

function schemasFor(rules: ValidationRule[] | undefined, secretsOnFile: readonly string[], requireDeliveryCheck: boolean) {
  const options = { requireSecrets: true, secretsOnFile, requireDeliveryCheck };
  if (!rules) return createOnboardingSchemas(undefined, options);
  const overrides: RuleOverrides = Object.fromEntries(
    rules.map((r) => [r.id, { active: r.active, severity: r.severity }]),
  );
  return createOnboardingSchemas(overrides, options);
}

/**
 * The same schemas for a draft that isn't the form's yet — Continue on My
 * drafts picks the step to open before the form's session knows the draft's
 * stored credentials, and the form's own schemas would count them missing.
 */
export function useSchemasForDraft(): (secretsOnFile: readonly string[]) => OnboardingSchemas {
  const rules = useRuleEnforcement().data;
  const { can } = useAuth();
  const requireDeliveryCheck = can("project:delivery-check");
  return useCallback((secretsOnFile) => schemasFor(rules, secretsOnFile, requireDeliveryCheck), [rules, requireDeliveryCheck]);
}
/** One field's blocking rules, as an administrator has them configured — for checks outside the wizard. */
export function useFieldRules(key: FormTextKey) {
  const rules = useRuleEnforcement().data;
  return useMemo(() => blockingRulesFor(key, rules
    ? Object.fromEntries(rules.map((r) => [r.id, { active: r.active, severity: r.severity }]))
    : undefined), [key, rules]);
}
export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: api.getSettings });
export const useMySessions = () => useQuery({ queryKey: keys.mySessions, queryFn: api.listMySessions });
export const useMySignIns = () => useQuery({ queryKey: keys.mySignIns, queryFn: api.listMySignIns });
/** Ends one of the person's other sessions, or every other one (`id` null). */
export const useEndSessions = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string | null) => { if (id) await api.endSession(id); else await api.endOtherSessions(); },
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.mySessions }),
  });
};
export const useAuditLog = (filters: api.AuditFilters = {}) => useQuery({ queryKey: keys.auditLog(filters), queryFn: () => api.listAuditLog(filters) });
// Polled, so a workflow notification arrives without a reload.
export const useNotifications = (filters: api.NotificationFilters = {}, options: { enabled?: boolean } = {}) =>
  useQuery({ queryKey: keys.notificationList(filters), queryFn: () => api.listNotifications(filters), refetchInterval: 15_000, enabled: options.enabled ?? true });
/**
 * The Notifications page and My activity load older entries page by page.
 * One infinite query holds every page, so a refetch reloads them in order,
 * each from where the one before it now ends: a notification that arrives
 * while older pages are open pushes the rest down instead of dropping one
 * between two pages.
 */
export const useNotificationPages = (filters: Omit<api.NotificationFilters, "before"> = {}, options: { enabled?: boolean } = {}) =>
  useInfiniteQuery({
    enabled: options.enabled ?? true,
    queryKey: [...keys.notificationList(filters), "pages"] as const,
    queryFn: ({ pageParam }) => api.listNotifications({ ...filters, before: pageParam }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.more ? last.notifications.at(-1)?.id : undefined),
    refetchInterval: 15_000,
  });
export const useHandover = (id: number, enabled: boolean) =>
  useQuery({ queryKey: keys.handover(id), queryFn: () => api.getHandover(id), enabled });
export const useUpdateHandover = (options?: UseMutationOptions<{ changed: boolean }, Error, { id: number; body: { tenantName: string; clientId: string; clientSecret?: string } }>) =>
  useInvalidating(({ id, body }) => api.updateHandover(id, body), [keys.projects], options);
export const useActivityPages = (filters: Omit<api.ActivityFilters, "before"> = {}) =>
  useInfiniteQuery({
    queryKey: keys.activity(filters),
    queryFn: ({ pageParam }) => api.listActivity({ ...filters, before: pageParam }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.more ? last.entries.at(-1)?.id : undefined),
  });
export const useUsers = () => useQuery({ queryKey: keys.users, queryFn: api.listUsers });
export const useAttachments = (owner: api.AttachmentOwner | null) =>
  useQuery({ queryKey: owner ? keys.attachments(owner) : ["attachments", "none"], queryFn: () => api.listAttachments(owner!), enabled: !!owner });
export const useDrafts = () => useQuery({ queryKey: keys.drafts, queryFn: api.listDrafts });
export const useDeleteDraft = (options?: UseMutationOptions<void, Error, number>) =>
  useInvalidating(api.deleteDraftById, [keys.drafts], options);

/** Which credentials the server holds. Their values never reach the browser. */
export function useSecretsOnFile(): readonly string[] {
  const change = useChangeForm();
  const draft = useDraftSession()?.secretsOnFile;
  return change ? change.secretsOnFile : draft ?? [];
}

/**
 * Products keyed by id — the lookup every project view needs to render a
 * product's name and accent colour. Empty while the catalogue loads, so call
 * sites fall back to the stored id rather than showing a blank.
 */
export function useProductLookup(): Record<string, ProductDefinition> {
  const products = useProducts();
  return useMemo(
    () => Object.fromEntries((products.data ?? []).map((p) => [p.id, p])),
    [products.data],
  );
}

/**
 * Display names for what a project stores as ids: "smart-web-pay,entervo-connect"
 * reads "entervo smart web pay, entervo connect"; a PSP stored as an id
 * ("worldline") or by name reads as its name. Falls back to the stored value.
 */
export function useCatalogueNames() {
  const products = useProductLookup();
  const psps = usePsps();
  return useMemo(() => ({
    products: (stored: string) => parseProducts(stored).map((id) => products[id]?.name ?? id).join(", "),
    psp: (stored: string) => (stored ? psps.data?.find((p) => p.id === stored || p.name.toLowerCase() === stored.toLowerCase())?.name ?? stored : ""),
  }), [products, psps.data]);
}

// ─── Writes ─────────────────────────────────────────────────────────────────

/**
 * Every mutation refreshes what it changed. `onSuccess` is passed through so a
 * caller can close a dialog or clear a form, without having to remember the
 * invalidation itself.
 */
function useInvalidating<TData, TVars>(
  mutationFn: (vars: TVars) => Promise<TData>,
  invalidate: readonly (readonly unknown[])[],
  options?: UseMutationOptions<TData, Error, TVars>,
) {
  const client = useQueryClient();
  return useMutation<TData, Error, TVars>({
    mutationFn,
    ...options,
    // Forwarded with a rest parameter so the caller's handler keeps whatever
    // arguments the library passes, without this wrapper pinning the arity.
    onSuccess: (...args) => {
      for (const key of invalidate) void client.invalidateQueries({ queryKey: [...key] });
      options?.onSuccess?.(...args);
    },
  });
}

// Completing deployment writes the installation, so its pages refresh too.
export const useUpdateProject = (options?: UseMutationOptions<Project, Error, { id: number; patch: api.ProjectPatch }>) =>
  useInvalidating(({ id, patch }) => api.updateProject(id, patch), [keys.projects, keys.notifications, ["installations"]], options);

/**
 * Saving a view writes the cache directly rather than refetching: the table
 * already shows the new view, and a refetch would only echo it back.
 */
export const useSaveProjectsView = () => {
  const client = useQueryClient();
  return useMutation<ProjectsView | null, Error, ProjectsView | null>({
    mutationFn: (view) => (view ? api.saveProjectsView(view) : api.resetProjectsView().then(() => null)),
    onSuccess: (view) => client.setQueryData(keys.projectsView, view),
  });
};

// ─── Installations ──────────────────────────────────────────────────────────
export const useInstallations = (enabled = true) => useQuery({ queryKey: keys.installations, queryFn: api.listInstallations, enabled });
export const useInstallation = (id: number) => useQuery({ queryKey: keys.installation(id), queryFn: () => api.getInstallation(id) });
/** Fetched fresh each time "Request a change" opens: it must start from the installation as it is now. */
export const useInstallationConfiguration = (id: number) =>
  useQuery({ queryKey: keys.installationConfiguration(id), queryFn: () => api.getInstallationConfiguration(id), staleTime: 0, gcTime: 0 });
// A change request is a project too, so the lists and the installation's own page refresh.
export const useRequestInstallationChange = (options?: UseMutationOptions<api.ChangeRequestResult, Error, { id: number; configuration: OnboardingForm; draftId?: number }>) =>
  useInvalidating(api.requestInstallationChange, [keys.installations, keys.projects, keys.drafts, ["installations"]], options);
export const useLinkCustomerUser = (options?: UseMutationOptions<unknown, Error, { customerId: number; email: string }>) =>
  useInvalidating(api.linkCustomerUser, [["installations"]], options);
export const useUnlinkCustomerUser = (options?: UseMutationOptions<void, Error, { customerId: number; userId: string }>) =>
  useInvalidating(api.unlinkCustomerUser, [["installations"]], options);

// ─── Account Managers and messaging ─────────────────────────────────────────
export const useAccountManagers = (enabled = true) =>
  useQuery({ queryKey: keys.accountManagers, queryFn: api.listAccountManagers, enabled });
// The projects list carries each project's account manager, so it refreshes too.
export const useSaveAccountManager = (options?: UseMutationOptions<AccountManager, Error, AccountManagerInput>) =>
  useInvalidating(api.saveAccountManager, [keys.accountManagers, keys.projects], options);
export const useDeleteAccountManager = (options?: UseMutationOptions<void, Error, number>) =>
  useInvalidating(api.deleteAccountManager, [keys.accountManagers, keys.projects], options);

export const useMessagingStatus = (enabled = true) =>
  useQuery({ queryKey: keys.messagingStatus, queryFn: api.getMessagingStatus, enabled });
/** The log refreshes on its own, so messages sent by someone else's click show up. */
export const useMessages = (enabled = true) =>
  useQuery({ queryKey: keys.messages, queryFn: api.listMessages, enabled, refetchInterval: 5_000 });
export const useMessage = (id: number | null) =>
  useQuery({ queryKey: keys.message(id ?? 0), queryFn: () => api.getMessage(id!), enabled: id !== null });
export const useSaveTeamsWebhook = (options?: UseMutationOptions<Awaited<ReturnType<typeof api.saveTeamsWebhook>>, Error, string>) =>
  useInvalidating(api.saveTeamsWebhook, [keys.messagingStatus], options);
export const useSendTestEmail = (options?: UseMutationOptions<OutboundMessage, Error, string>) =>
  useInvalidating(api.sendTestEmail, [keys.messages], options);
export const useSendTestTeams = (options?: UseMutationOptions<OutboundMessage, Error, void>) =>
  useInvalidating(() => api.sendTestTeams(), [keys.messages], options);
export const useClearMessages = (options?: UseMutationOptions<void, Error, void>) =>
  useInvalidating(() => api.clearMessages(), [keys.messages], options);

export const useCreateTemplate = (options?: UseMutationOptions<CountryTemplate, Error, TemplateDraft>) =>
  useInvalidating(api.createTemplate, [keys.templates], options);

export const useUpdateTemplate = (options?: UseMutationOptions<CountryTemplate, Error, { id: number; patch: Partial<TemplateDraft> }>) =>
  useInvalidating(({ id, patch }) => api.updateTemplate(id, patch), [keys.templates], options);

export const useDeleteTemplate = (options?: UseMutationOptions<void, Error, number>) =>
  useInvalidating(api.deleteTemplate, [keys.templates], options);

export const useUpdateRule = (options?: UseMutationOptions<unknown, Error, { id: number; patch: { active?: boolean; severity?: "error" | "warning" } }>) =>
  useInvalidating(({ id, patch }) => api.updateRule(id, patch), [keys.rules, keys.ruleEnforcement], options);

export const useUpdateSettings = (options?: UseMutationOptions<PlatformConfig, Error, Partial<PlatformConfig>>) =>
  useInvalidating(api.updateSettings, [keys.settings], options);

export const useMarkNotifications = () => useInvalidating(api.markNotifications, [keys.notifications]);

export const useCreateUser = (options?: UseMutationOptions<Awaited<ReturnType<typeof api.createUser>>, Error, { email: string; name: string; partner?: string; roles: UserRole[]; password?: string }>) =>
  useInvalidating(api.createUser, [keys.users], options);

export const useUpdateUser = (options?: UseMutationOptions<unknown, Error, { id: string; patch: { name?: string; partner?: string; status?: string; roles?: UserRole[]; countries?: string[]; allCountries?: boolean } }>) =>
  useInvalidating(({ id, patch }) => api.updateUser(id, patch), [keys.users], options);

export const useIssueActivationLink = (options?: UseMutationOptions<api.Invitation, Error, string>) =>
  useInvalidating(api.issueActivationLink, [keys.users], options);

export const useIssuePasswordResetLink = (options?: UseMutationOptions<api.Invitation, Error, string>) =>
  useInvalidating(api.issuePasswordResetLink, [keys.users], options);

export const useDeleteUser = (options?: UseMutationOptions<void, Error, string>) =>
  useInvalidating(api.deleteUser, [keys.users], options);

/** A fresh name for one submission attempt. */
const submissionKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/**
 * Every attempt to submit the same form carries the same key, so a double
 * click or a retry after a lost answer gets back the one request the server
 * made. A successful submission starts a new key for the next form.
 */
export const useSubmitDraft = (options?: UseMutationOptions<Project, Error, OnboardingForm>) => {
  const key = useRef(submissionKey());
  // The draft being edited becomes the request, and is removed with it.
  const draftId = useDraftSession()?.draftId ?? null;
  return useInvalidating((draft: OnboardingForm) => api.submitDraft(draft, key.current, draftId), [keys.projects, keys.drafts], {
    ...options,
    onSuccess: (...args) => {
      key.current = submissionKey();
      options?.onSuccess?.(...args);
    },
  });
};

// Every lifecycle step changes the request, its history and someone's notifications.
const LIFECYCLE_KEYS = [keys.projects, keys.notifications, ["activity"], ["installations"]] as const;
export const useProjectAction = (options?: UseMutationOptions<Project, Error, api.ProjectActionInput>) =>
  useInvalidating(api.projectAction, LIFECYCLE_KEYS, options);
export const useResubmitProject = (options?: UseMutationOptions<Project, Error, { id: number; configuration: OnboardingForm; message?: string; version?: number }>) =>
  useInvalidating(api.resubmitProject, LIFECYCLE_KEYS, options);
export const useAddProjectComment = (options?: UseMutationOptions<unknown, Error, { id: number; message: string }>) =>
  useInvalidating(api.addProjectComment, [keys.projects], options);

// ─── Cancellations ─────────────────────────────────────────────────────────
export const useCancellations = (state: "open" | "closed") =>
  useQuery({ queryKey: keys.cancellations(state), queryFn: () => api.listCancellations(state) });
export const useInstallationCancellations = (id: number) =>
  useQuery({ queryKey: keys.installationCancellations(id), queryFn: () => api.installationCancellations(id) });
/** The sidebar badge and the dashboard banner share it. */
// Re-checked as often as the bell: the daily check can open a task at any time.
export const useCancellationsWaiting = (enabled = true) =>
  useQuery({ queryKey: keys.cancellationsWaiting, queryFn: api.cancellationsWaiting, enabled, refetchInterval: 15_000 });
// Recording or confirming changes the installation's products and the inbox too.
const CANCELLATION_KEYS = [["cancellations"], ["installations"], keys.notifications] as const;
export const useRecordCancellation = (options?: UseMutationOptions<CancellationView, Error, Parameters<typeof api.recordCancellation>[0]>) =>
  useInvalidating(api.recordCancellation, CANCELLATION_KEYS, options);
export const useWithdrawCancellation = (options?: UseMutationOptions<CancellationView, Error, { id: number; reason: string }>) =>
  useInvalidating(api.withdrawCancellation, CANCELLATION_KEYS, options);
export const useConfirmCancellationTask = (options?: UseMutationOptions<CancellationView, Error, { id: number; task: CancellationTask }>) =>
  useInvalidating(api.confirmCancellationTask, CANCELLATION_KEYS, options);
