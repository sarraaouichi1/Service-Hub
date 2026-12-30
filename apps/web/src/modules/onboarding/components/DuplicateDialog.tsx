import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useFormContext } from "react-hook-form";
import { parseProducts } from "@service-hub/shared";
import type { OnboardingForm, ProjectStatus } from "../../../types";
import type * as api from "../../../api/resources";
import { Icon } from "../../../components/Icon";
import { STATUS_MAP } from "../../../data/display";
import { useProductLookup } from "../../../queries";
import { useAuth } from "../../auth/useAuth";
import { useOnboarding } from "../context/onboardingContext";

type Choice = "change" | "new-site" | "back";

/** The duplicate check's question: what is on record, and what to do about it. See useDuplicateGate. */
export function DuplicateDialog({ report, opId, onSubmitAnyway, onGoBack, onCancel }: {
  report: api.DuplicateReport; opId: string; onSubmitAnyway: () => void; onGoBack: () => void; onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const { can } = useAuth();
  const { persistDraft } = useOnboarding();
  const productById = useProductLookup();
  const live = report.installations[0];
  const canChange = Boolean(live) && can("installation:change");
  // The check is on the operator ID — one company — not on products. A request
  // under way for other products than this one is the ordinary "one product,
  // then the next" case, so Submit anyway is the default there.
  const { getValues } = useFormContext<OnboardingForm>();
  const mine: string[] = parseProducts(getValues().product);
  const otherProductsOnly = !live && report.requests.length > 0
    && report.requests.every((r) => !r.products.some((p) => mine.includes(p)));
  const [choice, setChoice] = useState<Choice>(canChange ? "change" : report.installations.length || otherProductsOnly ? "new-site" : "back");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  const go = async () => {
    if (choice === "back") return onGoBack();
    if (choice === "new-site") return onSubmitAnyway();
    // Into a change request: the draft is saved first, so its answers can be
    // carried over and it stays in My drafts if the change is abandoned.
    setBusy(true);
    try {
      const saved = await persistDraft(getValues());
      onCancel();
      await navigate({ to: "/onboarding/installations/$id/change", params: { id: String(live!.id) }, search: { fromDraft: saved.id } });
    } catch (e) {
      setFailure((e as Error).message);
      setBusy(false);
    }
  };

  const title = live
    ? `${live.customer} is already live`
    : report.requests.length
      ? `A request for operator ${opId} is already under way`
      : `Operator ID ${opId} is already registered with S&B`;

  return (
    <dialog ref={dialog} className="modal duplicate-dialog" onClose={onCancel} aria-labelledby="dup-title">
      <div className="eyebrow" style={{ color: "var(--status-changes-text)" }}>Before you submit</div>
      <h2 id="dup-title" className="modal-title">{title}</h2>
      <p className="modal-desc">
        Operator ID <span className="mono">{opId}</span> in this request matches {live ? "an installation that is already onboarded" : report.requests.length ? "a request S&B is already working on" : "a customer of another partner"}.
        {live && " Submitting it as a new onboarding would create a second installation for the same company."}
        {otherProductsOnly && " It is for other products than this one, so it is probably the same company onboarding another product."}
      </p>

      {report.installations.map((i) => (
        <dl key={i.id} className="dup-facts">
          <dt>Installation</dt><dd><strong>{i.name}</strong></dd>
          <dt>Customer</dt><dd>{i.customer}</dd>
          <dt>Onboarded</dt><dd>{new Date(i.onboardedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</dd>
          <dt>Products</dt><dd>{i.products.map((p) => productById[p]?.name ?? p).join(", ") || "—"}</dd>
          <dt>Cell computers · car parks</dt><dd>{i.cellComputers} · {i.facilities}</dd>
        </dl>
      ))}
      {report.requests.length > 0 && (
        <ul className="dup-requests">
          {report.requests.map((r) => (
            <li key={r.id}>
              Request #{r.id} — {r.name} ({r.products.map((p) => productById[p]?.name ?? p).join(", ") || "no product"}), {STATUS_MAP[r.status as ProjectStatus]?.label ?? r.status}{" "}
              <Link to="/onboarding/projects/$id" params={{ id: String(r.id) }} target="_blank">Open it in a new tab <Icon name="arrowRight" size={11} /></Link>
            </li>
          ))}
        </ul>
      )}
      {!live && report.otherInstallations > 0 && (
        <p className="small text-muted">It belongs to a customer you can't see. Check the ID, or ask your Account Manager before submitting.</p>
      )}

      <fieldset className="dup-choices">
        <legend className="form-label">What would you like to do?</legend>
        {canChange && (
          <label className={`dup-choice${choice === "change" ? " on" : ""}`}>
            <input type="radio" name="dup" checked={choice === "change"} onChange={() => setChoice("change")} />
            <span>
              <strong>Request a change to {live!.name}</strong> <span className="badge badge-approved">Recommended</span>
              <span className="dup-hint">Adds what this request has that the installation doesn't — products, cell computers, car parks. Your answers are carried over; your draft stays in My drafts.</span>
            </span>
          </label>
        )}
        <label className={`dup-choice${choice === "new-site" ? " on" : ""}`}>
          <input type="radio" name="dup" checked={choice === "new-site"} onChange={() => setChoice("new-site")} />
          <span>
            <strong>{live ? "Submit as a new site for the same operator" : "Submit anyway"}</strong>
            <span className="dup-hint">{live ? "It is a separate site. It is linked to the existing customer; no new customer is created." : "Both go ahead; S&B links them to the same customer."}</span>
          </span>
        </label>
        <label className={`dup-choice${choice === "back" ? " on" : ""}`}>
          <input type="radio" name="dup" checked={choice === "back"} onChange={() => setChoice("back")} />
          <span>
            <strong>Go back and check the operator ID</strong>
            <span className="dup-hint">Returns to the operator details with the ID selected.</span>
          </span>
        </label>
      </fieldset>

      {failure && <div className="error-msg" role="alert">⚠ {failure}</div>}
      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void go()}>
          {busy ? "Opening…" : choice === "change" ? "Continue as a change request" : choice === "new-site" ? "Submit" : "Go back"}
          {!busy && <Icon name="arrowRight" size={14} />}
        </button>
      </div>
    </dialog>
  );
}
