import { createContext, useContext } from "react";

/**
 * "Simple" form mode, for people filling in their own onboarding request (the
 * Customer / Operator role): every optional field steps aside and only what
 * the selected products' sheets require is asked. Required-ness is already
 * computed per field for the asterisk, so `Field` decides from that — no step
 * needs a second, slimmer copy of itself.
 */
const SimpleFormContext = createContext(false);

export const SimpleFormProvider = SimpleFormContext.Provider;

export function useSimpleForm(): boolean {
  return useContext(SimpleFormContext);
}

/**
 * Which form the steps are filling in. Normally the signed-in person's
 * onboarding draft: steps autosave it, and the credentials it holds count as
 * given. For a change to a live installation the steps are the same but the
 * form isn't a draft — nothing autosaves, and the credentials on file are the
 * installation's, as the server reported them. A request sent back for changes
 * is corrected the same way, with the request's own credentials on file.
 */
export interface ChangeFormSession {
  /** A change to this live installation… */
  installationId?: number;
  /** …or a correction to this submitted request, after it was sent back. */
  projectId?: number;
  secretsOnFile: readonly string[];
}

const ChangeFormContext = createContext<ChangeFormSession | null>(null);

export const ChangeFormProvider = ChangeFormContext.Provider;

/** The change-request session, or null inside the ordinary onboarding form. */
export function useChangeForm(): ChangeFormSession | null {
  return useContext(ChangeFormContext);
}

/**
 * The draft the onboarding form is editing: its id once it has been saved, and
 * which credentials the server holds for it. Provided by OnboardingProvider;
 * read by the schemas (a credential on file counts as given) and by submit
 * (which draft becomes the request).
 */
export interface DraftSession {
  draftId: number | null;
  secretsOnFile: readonly string[];
}
const DraftSessionContext = createContext<DraftSession | null>(null);
export const DraftSessionProvider = DraftSessionContext.Provider;
export const useDraftSession = () => useContext(DraftSessionContext);
