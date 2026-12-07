import { useState } from "react";
import type { Project } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { useFieldRules, useUpdateProject } from "../../../queries";
import { ApiError } from "../../../api";

/**
 * Sales' release of a request to DevOps: the sales order number, entered or
 * confirmed, and the button that needs it. The server refuses a release
 * without one, so the button waits for it too. Used in the Sales queue and on
 * the request's own page.
 */
export function ConfirmDelivery({ project: p, onDone }: { project: Project; onDone?: () => void }) {
  const rules = useFieldRules("salesOrderNumber");
  const [son, setSon] = useState(p.salesOrderNumber ?? "");
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<{ field?: string; general?: string } | null>(null);
  const advance = useUpdateProject({
    onSuccess: () => onDone?.(),
    onError: (error) => {
      const field = error instanceof ApiError ? error.fieldErrors?.salesOrderNumber : undefined;
      setServerError(field ? { field } : { general: error.message });
    },
  });

  // A change that adds no product carries no sales order of its own.
  const needsNumber = p.requiresSalesOrder !== false;
  const trimmed = son.trim();
  const ruleError = trimmed ? rules.find((rule) => !rule.check!(trimmed))?.message : undefined;
  const fieldError = serverError?.field ?? (touched ? ruleError ?? (trimmed || !needsNumber ? undefined : "Enter the sales order number to release this request") : undefined);
  const ready = (!needsNumber || trimmed !== "") && !ruleError;
  const inputId = `son-${p.id}`;

  return (
    <div className="confirm-delivery">
      <div className="son-field">
        <label htmlFor={inputId} className="son-label">Sales order number {needsNumber && <span className="required">*</span>}</label>
        <input id={inputId} className={`form-input mono${fieldError ? " error" : ""}`} value={son}
          placeholder="e.g. 4500123456" autoComplete="off" aria-invalid={Boolean(fieldError)}
          onChange={(e) => { setSon(e.target.value); setServerError(null); }}
          onBlur={() => setTouched(true)} />
        {fieldError
          ? <span className="error-msg" role="alert">⚠ {fieldError}</span>
          : <span className="form-hint">{p.salesOrderNumber ? "Given in the Delivery Check — confirm or correct it" : needsNumber ? "Required before deployment" : "Optional — this change adds no product"}</span>}
      </div>
      <button
        type="button"
        className="btn btn-primary btn-sales"
        disabled={advance.isPending || !ready}
        title={ready ? undefined : "Enter the sales order number first"}
        onClick={() => advance.mutate({ id: p.id, patch: { salesOrderNumber: trimmed, status: "approved", version: p.version } })}>
        <Icon name="check" size={13} /> {advance.isPending ? "Confirming…" : "Confirm delivery & pass to DevOps"}
      </button>
      {serverError?.general && <div className="error-msg" role="alert">⚠ {serverError.general}</div>}
    </div>
  );
}
