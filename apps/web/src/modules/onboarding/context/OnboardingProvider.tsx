import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode, SetStateAction } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FormProvider, useForm } from "react-hook-form";
import type { Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { AuthUser } from "@service-hub/shared";
import type { OnboardingForm } from "../../../types";
import { useNavigate } from "@tanstack/react-router";
import { normalizeDraft } from "@service-hub/shared";
import { keys, useMarkAllRead, useMarkRead, useNotifications, useOnboardingSchemas } from "../../../queries";
import * as api from "../../../api/resources";
import { ApiError } from "../../../api";
import { DraftSessionProvider } from "../../../components/formMode";
import { onboardingLayoutFor } from "../../../data/display";

import { OnboardingContext } from "./onboardingContext";


export function OnboardingProvider(
  { children, currentUser }: { children: ReactNode; currentUser: AuthUser },
) {
  const notifsQuery = useNotifications();
  const markAllMutation = useMarkAllRead();
  const markOneMutation = useMarkRead();
  // Memoised so an empty list isn't a fresh array on every render, which
  // would make the context value change constantly.
  const notifsData = notifsQuery.data;
  const notifs = useMemo(() => notifsData ?? [], [notifsData]);
  const [declared, setDeclared] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  /**
   * `onTouched` is what makes the wizard feel right: a field stays quiet while
   * it is first being filled in, speaks up once the user leaves it or presses
   * Continue, and then re-checks on every keystroke so the message clears the
   * moment the value is fixed. It also keeps `isValid` maintained, which is
   * what gates the submit button.
   */
  // Which draft the form is editing, kept for the tab so a reload reopens it.
  // Null until the first save of a new onboarding creates one.
  const queryClient = useQueryClient();
  const [activeDraftId, setActiveDraftIdState] = useState<number | null>(readActiveDraft);
  const activeIdRef = useRef(activeDraftId);
  const setActiveDraftId = useCallback((id: number | null) => {
    activeIdRef.current = id;
    writeActiveDraft(id);
    setActiveDraftIdState(id);
  }, []);
  const activeDraft = useQuery({
    queryKey: keys.draftById(activeDraftId ?? 0),
    queryFn: () => api.getDraftById(activeDraftId!),
    enabled: activeDraftId !== null,
    retry: false,
  });
  const activeSecrets = activeDraft.data?.secretsOnFile;
  const draftSession = useMemo(
    () => ({ draftId: activeDraftId, secretsOnFile: activeDraftId !== null ? activeSecrets ?? [] : [] }),
    [activeDraftId, activeSecrets],
  );

  /**
   * Resolved against the rules as an administrator has them configured, not the
   * ones compiled in — so switching a rule off on the admin screen actually
   * stops the wizard enforcing it.
   *
   * The cast is needed because the schema's parsed output has every key present
   * (each field normalises undefined to a blank value), while the draft type
   * keeps them optional — the wizard lets you move between steps before
   * anything is filled in. The two agree on field names and value types, which
   * is what the resolver actually uses.
   */
  const schemas = useOnboardingSchemas(draftSession);
  const resolver = useMemo(
    () => zodResolver(schemas.onboardingDraftSchema) as unknown as Resolver<OnboardingForm>,
    [schemas],
  );

  const form = useForm<OnboardingForm>({
    resolver,
    defaultValues: {},
    mode: "onTouched",
  });

  const markAllRead = useCallback(() => markAllMutation.mutate(), [markAllMutation]);
  const markRead = useCallback((id: number) => markOneMutation.mutate(id), [markOneMutation]);

  const { reset: resetForm } = form;
  // Seed the form from a draft once, when it is opened — not on every refetch.
  // Every save refreshes the draft, and resetting to it then wiped whatever had
  // been typed while the save was in flight. After seeding, the form owns its
  // values until another draft is opened.
  const seededFor = useRef<number | null>(null);
  useEffect(() => {
    if (activeDraftId === null || seededFor.current === activeDraftId || !activeDraft.isSuccess) return;
    seededFor.current = activeDraftId;
    resetForm(normalizeDraft(activeDraft.data.draft ?? {}));
  }, [activeDraftId, activeDraft.isSuccess, activeDraft.data, resetForm]);
  // A draft submitted or deleted elsewhere fails to load; the next save then
  // gets a 404 and `persistDraft` keeps the work as a new draft.

  /**
   * Saves the form as the draft it is editing, creating the draft on the first
   * save. Saves arriving while that creation is in flight — the autosave on
   * choosing a product, then a click on Save — wait for it and update the
   * same draft instead of creating a second.
   */
  const creating = useRef<Promise<number> | null>(null);
  const persistDraft = useCallback(async (values: OnboardingForm): Promise<api.OpenedDraft> => {
    const remember = (saved: api.OpenedDraft) => {
      queryClient.setQueryData(keys.draftById(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: keys.drafts, exact: true });
      return saved;
    };
    const create = async () => {
      const made = api.createDraft(values).then((saved) => {
        seededFor.current = saved.id;
        setActiveDraftId(saved.id);
        return saved;
      });
      creating.current = made.then((saved) => saved.id);
      try { return remember(await made); } finally { creating.current = null; }
    };
    if (activeIdRef.current === null) {
      if (!creating.current) return create();
      return remember(await api.saveDraftById(await creating.current, values));
    }
    try {
      return remember(await api.saveDraftById(activeIdRef.current, values));
    } catch (error) {
      // The draft went away (submitted or deleted in another tab): keep the
      // work as a new draft rather than losing it.
      if (error instanceof ApiError && error.status === 404) { setActiveDraftId(null); return create(); }
      throw error;
    }
  }, [queryClient, setActiveDraftId]);

  const { reset } = form;
  const resetDraft = useCallback(() => {
    reset({});
    setDeclared(false);
    setSubmitted(false);
  }, [reset]);

  // Customers and DevOps fill the request on one page; everyone else walks
  // the step-by-step wizard. Both forms share this provider's form state.
  const navigate = useNavigate();
  const { onePage } = onboardingLayoutFor(currentUser.roles);
  const openWizard = useCallback(
    () => onePage
      ? navigate({ to: "/onboarding/request" })
      : navigate({ to: "/onboarding/wizard/$step", params: { step: "0" }, search: { project: undefined } }),
    [navigate, onePage],
  );

  /** "New onboarding": an empty form that becomes a new draft on its first save. Other drafts are kept. */
  const startNewOnboarding = useCallback(() => {
    resetDraft();
    seededFor.current = null;
    setActiveDraftId(null);
    void openWizard();
  }, [resetDraft, setActiveDraftId, openWizard]);

  /** Opens one of the person's drafts in the form, fresh from the server. */
  const openDraft = useCallback(async (id: number) => {
    const opened = await queryClient.fetchQuery({ queryKey: keys.draftById(id), queryFn: () => api.getDraftById(id), staleTime: 0 });
    resetForm(normalizeDraft(opened.draft ?? {}));
    setDeclared(false);
    setSubmitted(false);
    seededFor.current = id;
    setActiveDraftId(id);
    void openWizard();
  }, [queryClient, resetForm, setActiveDraftId, openWizard]);

  /** After a draft is deleted from the list: if the form was editing it, the form lets it go too. */
  const forgetDraft = useCallback((id: number) => {
    if (activeIdRef.current === id) { resetDraft(); seededFor.current = null; setActiveDraftId(null); }
  }, [resetDraft, setActiveDraftId]);

  // A submitted draft became a request; the next save starts a new draft.
  const markSubmitted = useCallback((value: SetStateAction<boolean>) => {
    setSubmitted((prev) => {
      const next = typeof value === "function" ? value(prev) : value;
      if (next) { seededFor.current = null; setActiveDraftId(null); }
      return next;
    });
  }, [setActiveDraftId]);

  const value = useMemo(
    () => ({
      currentUser,
      notifs, markAllRead, markRead,
      declared, setDeclared,
      submitted, setSubmitted: markSubmitted,
      resetDraft,
      activeDraftId, persistDraft, startNewOnboarding, openDraft, forgetDraft,
    }),
    [currentUser, notifs, markAllRead, markRead, declared, submitted, markSubmitted, resetDraft, activeDraftId, persistDraft, startNewOnboarding, openDraft, forgetDraft],
  );

  return (
    <OnboardingContext.Provider value={value}>
      <DraftSessionProvider value={draftSession}>
        <FormProvider {...form}>{children}</FormProvider>
      </DraftSessionProvider>
    </OnboardingContext.Provider>
  );
}

const ACTIVE_DRAFT_KEY = "service-hub-active-draft";
function readActiveDraft(): number | null {
  try {
    const raw = sessionStorage.getItem(ACTIVE_DRAFT_KEY);
    return raw && /^\d+$/.test(raw) ? Number(raw) : null;
  } catch { return null; }
}
function writeActiveDraft(id: number | null) {
  try {
    if (id === null) sessionStorage.removeItem(ACTIVE_DRAFT_KEY); else sessionStorage.setItem(ACTIVE_DRAFT_KEY, String(id));
  } catch { /* storage unavailable: the draft just isn't reopened after a reload */ }
}
