import { useRef, useState } from "react";
import type { OnboardingForm } from "../../../types";
import * as api from "../../../api/resources";
import { DuplicateDialog } from "./DuplicateDialog";

/**
 * Before a new onboarding is submitted, is its operator already on record? A
 * second onboarding of a live operator creates a second installation of the
 * same company — usually a mistake, sometimes a new site. So the person is
 * shown what exists and chooses: request a change to the live installation
 * (their answers carried over), submit it as a new site, or go back and check
 * the ID.
 *
 * `guard(values)` resolves true when submission should go ahead.
 */
export function useDuplicateGate({ onGoBack }: { onGoBack: () => void }) {
  const [report, setReport] = useState<{ data: api.DuplicateReport; opId: string } | null>(null);
  const resolver = useRef<((go: boolean) => void) | null>(null);
  const [checking, setChecking] = useState(false);

  const guard = async (values: OnboardingForm): Promise<boolean> => {
    const opId = (values.opId ?? "").trim();
    if (!/^\d{5}$/.test(opId)) return true;
    setChecking(true);
    let data: api.DuplicateReport;
    try {
      data = await api.checkDuplicates(opId);
    } catch {
      // The check is advice; if it can't run, submitting still works and the
      // workflow catches a duplicate later.
      return true;
    } finally {
      setChecking(false);
    }
    const any = data.installations.length + data.otherInstallations + data.requests.length + data.otherRequests > 0;
    if (!any) return true;
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setReport({ data, opId });
    });
  };

  const close = (go: boolean) => {
    resolver.current?.(go);
    resolver.current = null;
    setReport(null);
  };

  const dialog = report && (
    <DuplicateDialog report={report.data} opId={report.opId}
      onSubmitAnyway={() => close(true)}
      onGoBack={() => { close(false); onGoBack(); }}
      onCancel={() => close(false)} />
  );
  return { guard, dialog, checking };
}

