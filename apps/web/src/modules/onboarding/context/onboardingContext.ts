import { createContext, useContext } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { AuthUser } from "@service-hub/shared";
import type { AppNotification, OnboardingForm } from "../../../types";
import type { OpenedDraft } from "../../../api/resources";

/**
 * State shared across the onboarding module that isn't the wizard draft.
 *
 * The draft itself now lives in a React Hook Form instance created alongside
 * this context and shared through `FormProvider` — see `OnboardingProvider`.
 * Both live at the module level rather than inside the wizard route because
 * each wizard step is its own route: state owned by a step would be destroyed
 * every time the user pressed Continue.
 */
export interface OnboardingContextValue {
  /** Whoever is signed in. Comes from the session, so nothing here changes it. */
  currentUser: AuthUser;
  notifs: AppNotification[];
  /** Marks every notification read on the server; the list refreshes from it. */
  markAllRead: () => void;
  /** Marks one read, for when the user opens it. */
  markRead: (id: number) => void;

  /** The final declaration tick. Not part of the draft, so not a form field. */
  declared: boolean;
  setDeclared: Dispatch<SetStateAction<boolean>>;
  submitted: boolean;
  setSubmitted: Dispatch<SetStateAction<boolean>>;
  /** Clear the draft so a new onboarding starts from scratch. */
  resetDraft: () => void;

  /** The draft the form is editing; null until a new onboarding is first saved. */
  activeDraftId: number | null;
  /**
   * Saves the form as that draft, creating it on the first save. Use through
   * `useSaveDraft`, which adds the pending/success state a button needs.
   */
  persistDraft: (values: OnboardingForm) => Promise<OpenedDraft>;
  /**
   * What every "New onboarding" button calls: an empty form that becomes a new
   * draft. The person's other drafts are kept — they are on My drafts.
   */
  startNewOnboarding: () => void;
  /** Opens one of the person's drafts in the form. */
  openDraft: (id: number) => Promise<void>;
  /** Tells the form a draft was deleted, in case it was the one being edited. */
  forgetDraft: (id: number) => void;
}

export const OnboardingContext = createContext<OnboardingContextValue | null>(null);

export function useOnboarding(): OnboardingContextValue {
  const ctx = useContext(OnboardingContext);
  if (!ctx) throw new Error("useOnboarding must be used inside <OnboardingProvider>");
  return ctx;
}
