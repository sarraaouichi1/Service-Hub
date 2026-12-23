import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { formatDay, lastActiveDay, openTasks, taskDue, type CancellationTask, type CancellationView } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { ApiError } from "../../../api";
import { useConfirmCancellationTask, useWithdrawCancellation } from "../../../queries";
import { useAuth } from "../../auth/useAuth";
import { CANCELLATION_STATUS } from "../../../data/display";

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";

/**
 * One cancellation: its dates, where it stands, and the confirmation that waits
 * for the person looking at it — DevOps' switch-off, the ISA team's end of
 * invoicing, or a withdrawal before the date.
 */
export function CancellationCard({ c, showInstallation }: { c: CancellationView; showInstallation?: boolean }) {
  const { can } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [reason, setReason] = useState("");
  const onError = (e: Error) => setError(e instanceof ApiError ? e.fieldErrors?.reason ?? e.message : e.message);
  const confirm = useConfirmCancellationTask({ onError, onSuccess: () => setError(null) });
  const withdraw = useWithdrawCancellation({ onError, onSuccess: () => { setWithdrawing(false); setError(null); } });
  const status = CANCELLATION_STATUS[c.status];
  const tasks = openTasks(c);
  const mayConfirm = (task: CancellationTask) =>
    task === "switch-off" ? can("project:deploy") && taskDue(c, "switch-off") : can("payment:confirm") && tasks.includes("invoicing");
  const products = c.products.map((p) => p.name).join(", ");

  const steps: { label: string; at: string | null; by?: string; todo?: boolean }[] = [
    { label: "Recorded", at: c.recordedAt, by: c.recordedBy },
    ...(c.status === "withdrawn"
      ? [{ label: `Withdrawn — ${c.withdrawReason}`, at: c.withdrawnAt, by: c.withdrawnBy }]
      : [
        { label: "DevOps and the ISA team told", at: c.noticeSentAt, todo: !c.noticeSentAt },
        { label: "Switched off in the hub", at: c.deactivatedAt, by: c.deactivatedAt ? "Service Hub" : undefined, todo: !c.deactivatedAt },
        { label: "Switched off on the customer's system", at: c.switchedOffAt, by: c.switchedOffBy, todo: !c.switchedOffAt },
        { label: "Invoicing stopped", at: c.invoicingStoppedAt, by: c.invoicingStoppedBy, todo: !c.invoicingStoppedAt },
      ]),
  ];

  return (
    <article className={`cancellation-card status-${c.status}`} data-cancellation={c.id} aria-label={`Cancellation of ${products}`}>
      <header className="cancellation-head">
        <div>
          <div className="cancellation-title">
            {products}
            {showInstallation && <> — <Link to="/onboarding/installations/$id" params={{ id: String(c.installationId) }}>{c.installationName}</Link></>}
          </div>
          <div className="cancellation-dates">
            Active until <strong>{formatDay(lastActiveDay(c.endsOn))}</strong> · Off from <strong>{formatDay(c.endsOn)}</strong>
            {showInstallation && <span className="text-muted"> · {c.customer}{c.country ? ` · ${c.country}` : ""}</span>}
          </div>
        </div>
        <span className={`badge ${status.cls}`}>{status.label}</span>
      </header>

      <dl className="cancellation-facts">
        <dt>Customer's reference</dt><dd>{c.reference}</dd>
        {c.note && <><dt>Note</dt><dd>{c.note}</dd></>}
        <dt>Sales order no.</dt><dd className="mono">{c.products.map((p) => p.salesOrderNumber).filter(Boolean).join(", ") || "—"}</dd>
        <dt>Purchase no.</dt><dd className="mono">{c.products.map((p) => p.purchaseNumber).filter(Boolean).join(", ") || "—"}</dd>
      </dl>

      <ol className="cancellation-steps">
        {steps.map((s) => (
          <li key={s.label} className={s.todo ? "todo" : "done"}>
            <Icon name={s.todo ? "clock" : "check"} size={13} />
            <span>{s.label}</span>
            {s.at && <span className="text-muted small">{when(s.at)}{s.by ? ` · ${s.by}` : ""}</span>}
          </li>
        ))}
      </ol>

      <div className="cancellation-actions">
        {mayConfirm("switch-off") ? (
          <button type="button" className="btn btn-primary btn-sm" disabled={confirm.isPending} onClick={() => confirm.mutate({ id: c.id, task: "switch-off" })}>
            <Icon name="check" size={14} /> Deactivation done
          </button>
        ) : can("project:deploy") && c.status === "scheduled" && (
          // DevOps sees its step before it opens, and when: the products stay on until their date.
          <span className="cancellation-later">
            <button type="button" className="btn btn-secondary btn-sm" disabled aria-describedby={`switch-off-from-${c.id}`}>
              <Icon name="check" size={14} /> Deactivation done
            </button>
            <span id={`switch-off-from-${c.id}`} className="text-muted small">Available from {formatDay(c.endsOn)}, when the hub switches the products off</span>
          </span>
        )}
        {mayConfirm("invoicing") && (
          <button type="button" className={`btn btn-sm ${taskDue(c, "invoicing") ? "btn-primary" : "btn-secondary"}`} disabled={confirm.isPending}
            onClick={() => confirm.mutate({ id: c.id, task: "invoicing" })}>
            <Icon name="check" size={14} /> Invoicing stopped
          </button>
        )}
        {can("installation:cancel") && c.status === "scheduled" && !withdrawing && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setWithdrawing(true)}>Withdraw</button>
        )}
      </div>
      {withdrawing && (
        <form className="cancellation-withdraw" onSubmit={(e) => { e.preventDefault(); withdraw.mutate({ id: c.id, reason }); }}>
          <label className="form-group">
            <span className="form-label">Why is it withdrawn?</span>
            <input className="form-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. the customer extended the contract" autoFocus />
          </label>
          <div className="cancellation-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={!reason.trim() || withdraw.isPending}>Withdraw cancellation</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setWithdrawing(false)}>Keep it</button>
          </div>
        </form>
      )}
      {error && <div className="error-msg" role="alert">⚠ {error}</div>}
    </article>
  );
}
