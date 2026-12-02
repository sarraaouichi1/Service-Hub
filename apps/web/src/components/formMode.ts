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
