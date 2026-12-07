import { useEffect, useRef } from "react";
import type { DraftWarning } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";

/** The soft-warning question: these values are unusual — submit them anyway? See useWarningGate. */
export function WarningsDialog({ warnings, onSubmitAnyway, onCancel }: {
  warnings: readonly DraftWarning[]; onSubmitAnyway: () => void; onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="modal warnings-dialog" onClose={onCancel} aria-labelledby="warn-title">
      <div className="eyebrow" style={{ color: "var(--color-warning-text)" }}>Before you submit</div>
      <h2 id="warn-title" className="modal-title">
        {warnings.length === 1 ? "One value is outside what S&B usually expects" : `${warnings.length} values are outside what S&B usually expects`}
      </h2>
      <p className="modal-desc">
        These don't stop the request. If they are right, submit; the reviewers will see that you confirmed them.
      </p>
      <ul className="warnings-list">
        {warnings.map((w, i) => (
          <li key={i}><Icon name="zap" size={13} color="var(--color-warning-text)" /> <strong>{w.field}</strong> — {w.message}</li>
        ))}
      </ul>
      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={() => dialog.current?.close()}>Go back and check</button>
        <button type="button" className="btn btn-primary" onClick={onSubmitAnyway}>
          Submit anyway <Icon name="arrowRight" size={14} />
        </button>
      </div>
    </dialog>
  );
}
