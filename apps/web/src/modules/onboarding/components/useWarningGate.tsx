import { useRef, useState } from "react";
import type { DraftWarning, OnboardingSchemas } from "@service-hub/shared";
import type { OnboardingForm } from "../../../types";
import { WarningsDialog } from "./WarningsDialog";

/**
 * Rules an administrator set to "warning" don't block; they are put to the
 * person before submitting, who confirms or goes back. The server records
 * what was confirmed in the request's history.
 *
 * `guard(values)` resolves true when submission should go ahead.
 */
export function useWarningGate(schemas: OnboardingSchemas) {
  const [shown, setShown] = useState<DraftWarning[] | null>(null);
  const resolver = useRef<((go: boolean) => void) | null>(null);

  const guard = (values: OnboardingForm): Promise<boolean> => {
    const warnings = schemas.draftWarnings(values);
    if (warnings.length === 0) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setShown(warnings);
    });
  };

  const close = (go: boolean) => {
    resolver.current?.(go);
    resolver.current = null;
    setShown(null);
  };

  const dialog = shown && <WarningsDialog warnings={shown} onSubmitAnyway={() => close(true)} onCancel={() => close(false)} />;
  return { guard, dialog };
}
