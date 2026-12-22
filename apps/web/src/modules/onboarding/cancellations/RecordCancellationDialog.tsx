import { useEffect, useRef, useState } from "react";
import { addDays, cancellationToday, formatDay, isDay, lastActiveDay } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { ApiError } from "../../../api";
import { useRecordCancellation } from "../../../queries";

/**
 * Records a customer's cancellation (shared/cancellations.ts). The date asked
 * for is the first day the products are off; the dialog says which day is the
 * last they work, so nobody has to remember which of the two is meant.
 */
export function RecordCancellationDialog({ installationId, installationName, products, onClose }: {
  installationId: number; installationName: string;
  /** Active products, and whether each is already in an open cancellation. */
  products: { id: string; name: string; taken: boolean }[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const free = products.filter((p) => !p.taken);
  const [chosen, setChosen] = useState<string[]>(free.length === 1 ? [free[0]!.id] : []);
  const [endsOn, setEndsOn] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const record = useRecordCancellation({
    onSuccess: () => dialog.current?.close(),
    onError: (e) => {
      if (e instanceof ApiError) { setErrors(e.fieldErrors ?? {}); setFailure(e.message); } else setFailure(e.message);
    },
  });
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  const today = cancellationToday();
  const valid = isDay(endsOn);
  const past = valid && endsOn <= today;
  const toggle = (id: string) => setChosen(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);

  return (
    <dialog ref={dialog} className="modal cancellation-dialog" onClose={onClose} aria-labelledby="cancel-title">
      <div className="modal-head">
        <div className="icon-tile sm"><Icon name="calendar" size={18} /></div>
        <div>
          <h2 id="cancel-title" className="modal-title">Record a cancellation</h2>
          <p className="modal-desc">
            For {installationName}. DevOps and the ISA team are told now, reminded before the date, and the hub switches
            the products off on the date itself.
          </p>
        </div>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); setFailure(null); record.mutate({ installationId, products: chosen, endsOn, reference, note }); }}>
        <fieldset className="cancellation-products">
          <legend className="form-label">Products the customer cancelled <span className="req-mark">*</span></legend>
          {products.map((p) => (
            <label key={p.id} className={`country-chip${chosen.includes(p.id) ? " on" : ""}${p.taken ? " muted" : ""}`}>
              <input type="checkbox" checked={chosen.includes(p.id)} disabled={p.taken} onChange={() => toggle(p.id)} />
              {p.name}{p.taken ? " — already cancelled" : ""}
            </label>
          ))}
          {errors.products && <div className="error-msg">{errors.products}</div>}
        </fieldset>
        <div className="form-grid">
          <label className="form-group">
            <span className="form-label">Off from <span className="req-mark">*</span></span>
            <input type="date" className={`form-input${errors.endsOn ? " error" : ""}`} value={endsOn} min={addDays(today, -365)} onChange={(e) => setEndsOn(e.target.value)} aria-describedby="cancel-ends-hint" />
            <span id="cancel-ends-hint" className={errors.endsOn ? "error-msg" : "form-hint"}>
              {errors.endsOn ?? (valid
                ? `Active until ${formatDay(lastActiveDay(endsOn))}, off from ${formatDay(endsOn)}${past ? " — already reached: it is switched off in the hub right away" : ""}`
                : "The first day the products no longer work, as in the customer's cancellation")}
            </span>
          </label>
          <label className="form-group">
            <span className="form-label">Customer's reference <span className="req-mark">*</span></span>
            <input className={`form-input${errors.reference ? " error" : ""}`} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. letter of 2 Dec, or the sales team's ticket" maxLength={200} />
            <span className={errors.reference ? "error-msg" : "form-hint"}>{errors.reference ?? "So anyone can find the cancellation itself"}</span>
          </label>
          <label className="form-group span2">
            <span className="form-label">Note</span>
            <textarea className="form-input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
          </label>
        </div>
        {failure && !Object.keys(errors).length && <div className="error-msg" role="alert">⚠ {failure}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={record.isPending || !chosen.length || !valid || !reference.trim()}>Record cancellation</button>
        </div>
      </form>
    </dialog>
  );
}
