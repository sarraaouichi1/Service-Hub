import { useEffect } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import type { OnboardingForm } from "../../../types";

/**
 * The one message a repeating list carries. The schema reports the first
 * offending row on the list itself; React Hook Form may nest it under `root`.
 * Typing in a row re-checks only that field, never the list, so the message
 * outlived its cause ("CC-02 — Cell computer ID is required" beside a filled
 * ID); while one is shown, every change to the rows checks the list again.
 */
export function RowListError({ name }: { name: "facilities" | "cellComputers" }) {
  const { formState, control, trigger } = useFormContext<OnboardingForm>();
  const rows = useWatch({ control, name });
  const listError = formState.errors[name] as { message?: string; root?: { message?: string } } | undefined;
  const message = listError?.message ?? listError?.root?.message;
  useEffect(() => {
    if (message) void trigger(name);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change to the rows should re-check
  }, [rows]);
  if (!message) return null;
  return <div className="error-msg" role="alert" style={{ margin: "10px 0" }}>⚠ {message}</div>;
}
