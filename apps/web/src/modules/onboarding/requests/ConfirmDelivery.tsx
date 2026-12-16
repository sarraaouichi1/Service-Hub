import { useState } from "react";
import { contractProblem, type Project } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { useFieldRules, useUpdateProject } from "../../../queries";
import { ApiError } from "../../../api";

/**
 * The ISA team's release of a request to DevOps. They see the requester's
 * purchase number, and enter the sales order number and, for a new
 * onboarding, the contract date — each entered or confirmed — and the button
 * that needs them. The server refuses a release without them (`contractProblem`
 * on both sides), so the button waits too. Used in the Sales queue and on the
 * request's own page.
 */
export function ConfirmDelivery({ project: p, onDone }: { project: Project; onDone?: () => void }) {
  const rules = useFieldRules("salesOrderNumber");
  const [son, setSon] = useState(p.salesOrderNumber ?? "");
  const [contract, setContract] = useState(p.contractValidUntil ?? "");
  const [contractTouched, setContractTouched] = useState(false);
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<{ field?: string; contract?: string; general?: string } | null>(null);
  const advance = useUpdateProject({
    onSuccess: () => onDone?.(),
    onError: (error) => {
      const fields = error instanceof ApiError ? error.fieldErrors : undefined;
      setServerError(fields?.salesOrderNumber ? { field: fields.salesOrderNumber }
        : fields?.contractDate ? { contract: fields.contractDate } : { general: error.message });
    },
  });

  // A change that adds no product carries no sales order of its own.
  const needsNumber = p.requiresSalesOrder !== false;
  const trimmed = son.trim();
  const ruleError = trimmed ? rules.find((rule) => !rule.check!(trimmed))?.message : undefined;
  const fieldError = serverError?.field ?? (touched ? ruleError ?? (trimmed || !needsNumber ? undefined : "Enter the sales order number to release this request") : undefined);
  // A change request rides on the installation's contract; a new onboarding brings its own.
  const needsContract = p.kind !== "change" && p.hasConfiguration !== false;
  const contractIssue = needsContract ? contractProblem(contract) : undefined;
  const contractError = serverError?.contract ?? (contractTouched || contract ? contractIssue : undefined);
  const ready = (!needsNumber || trimmed !== "") && !ruleError && !contractIssue;
  const inputId = `son-${p.id}`;
  const contractId = `contract-${p.id}`;

  return (
    <div className="confirm-delivery">
      {p.hasConfiguration !== false && p.kind !== "change" && (
        <div className="son-field purchase-field">
          <span className="son-label">Purchase number</span>
          <span className={`purchase-value mono${p.purchaseNumber ? "" : " missing"}`} data-purchase-number>{p.purchaseNumber || "Not given"}</span>
          <span className="form-hint">From the requester — check it against the order</span>
        </div>
      )}
      <div className="son-field">
        <label htmlFor={inputId} className="son-label">Sales order number {needsNumber && <span className="required">*</span>}</label>
        <input id={inputId} className={`form-input mono${fieldError ? " error" : ""}`} value={son}
          placeholder="e.g. 4500123456" autoComplete="off" aria-invalid={Boolean(fieldError)}
          onChange={(e) => { setSon(e.target.value); setServerError(null); }}
          onBlur={() => setTouched(true)} />
        {fieldError
          ? <span className="error-msg" role="alert">⚠ {fieldError}</span>
          : <span className="form-hint">{needsNumber ? "Required before deployment" : "Optional — this change adds no product"}</span>}
      </div>
      {needsContract && (
        <div className="son-field contract-field">
          <label htmlFor={contractId} className="son-label">Contract valid until <span className="required">*</span></label>
          <input id={contractId} type="date" className={`form-input${contractError ? " error" : ""}`} value={contract}
            aria-invalid={Boolean(contractError)}
            onChange={(e) => { setContract(e.target.value); setServerError(null); }}
            onBlur={() => setContractTouched(true)} />
          {contractError
            ? <span className="error-msg" role="alert">⚠ {contractError}</span>
            : <span className={`form-hint${contract ? " contract-ok" : ""}`}>
                {contract ? "✓ Valid contract" : "Required before deployment"}
              </span>}
        </div>
      )}
      <button
        type="button"
        className="btn btn-primary btn-sales"
        disabled={advance.isPending || !ready}
        title={ready ? undefined : needsContract ? "Enter the sales order number and a valid contract date first" : "Enter the sales order number first"}
        onClick={() => advance.mutate({ id: p.id, patch: {
          salesOrderNumber: trimmed, status: "approved", version: p.version,
          ...(needsContract ? { contractDate: contract } : {}),
        } })}>
        <Icon name="check" size={13} /> {advance.isPending ? "Confirming…" : "Confirm delivery & pass to DevOps"}
      </button>
      {serverError?.general && <div className="error-msg" role="alert">⚠ {serverError.general}</div>}
    </div>
  );
}
