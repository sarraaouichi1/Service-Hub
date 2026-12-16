import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ACTION_NEEDS_MESSAGE, REQUEST_SECTIONS, type Project } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { keys, useProjectAction } from "../../../queries";
import { ApiError } from "../../../api";

export type DialogAction = "send-back" | "reject" | "reopen" | "withdraw";

const COPY: Record<DialogAction, { title: (p: Project) => string; desc: string; label: string; placeholder: string; confirm: string; danger?: boolean }> = {
  "send-back": {
    title: (p) => `Send back to ${p.pm}`,
    desc: "The request goes back to its submitter to correct. They see your note and the parts you mark, and resubmit it to you.",
    label: "What needs to change?",
    placeholder: "e.g. CC-South: the public IP is the temporary one — please enter the final address.",
    confirm: "Send back",
  },
  reject: {
    title: (p) => `Reject ${p.name}`,
    desc: "The request is closed and the submitter is told why. The ISA team can reopen it later if the reason no longer holds.",
    label: "Reason",
    placeholder: "e.g. No signed contract for this site.",
    confirm: "Reject request",
    danger: true,
  },
  reopen: {
    title: (p) => `Reopen ${p.name}`,
    desc: "The request goes back to where it started, and whoever acts on it there is told.",
    label: "Note (optional)",
    placeholder: "e.g. Contract signed on 4 December.",
    confirm: "Reopen",
  },
  withdraw: {
    title: (p) => `Withdraw ${p.name}?`,
    desc: "Nobody works on it any more, and it can't be resubmitted. To change it instead, ask for changes in a comment.",
    label: "Reason (optional)",
    placeholder: "e.g. The site opening is postponed to next year.",
    confirm: "Withdraw request",
    danger: true,
  },
};

/** The confirmation for a lifecycle step: what it does, the note it needs, and the step itself. */
export function ActionDialog({ project, action, onClose }: { project: Project; action: DialogAction; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  const copy = COPY[action];
  const [message, setMessage] = useState("");
  const [sections, setSections] = useState<string[]>([]);
  const [touched, setTouched] = useState(false);
  const [failure, setFailure] = useState<{ message: string; stale: boolean } | null>(null);
  const mutation = useProjectAction({
    onSuccess: () => dialog.current?.close(),
    onError: (e) => setFailure({ message: e.message, stale: e instanceof ApiError && e.status === 409 }),
  });

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  const needsMessage = ACTION_NEEDS_MESSAGE[action];
  const missing = needsMessage && message.trim() === "";
  const toggle = (id: string) => setSections((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const submit = () => {
    setTouched(true);
    if (missing) return;
    mutation.mutate({ id: project.id, action, message: message.trim(), sections: action === "send-back" ? sections : undefined, version: project.version });
  };

  return (
    <dialog ref={dialog} className="modal action-dialog" onClose={onClose} aria-labelledby="action-title">
      <div className="modal-head">
        <div className={`icon-tile sm${copy.danger ? " danger" : ""}`}><Icon name={action === "send-back" ? "arrowLeft" : copy.danger ? "alert" : "refresh"} size={18} /></div>
        <div>
          <h2 id="action-title" className="modal-title">{copy.title(project)}</h2>
          <p className="modal-desc">{copy.desc}</p>
        </div>
      </div>

      <div className="form-group">
        <label htmlFor="action-message" className="form-label">{copy.label}{needsMessage && <span className="required"> *</span>}</label>
        <textarea id="action-message" className={`form-input${touched && missing ? " error" : ""}`} rows={4} maxLength={2000}
          value={message} placeholder={copy.placeholder} aria-invalid={touched && missing}
          onChange={(e) => setMessage(e.target.value)} onBlur={() => setTouched(true)} autoFocus />
        {touched && missing
          ? <span className="error-msg" role="alert">⚠ {action === "send-back" ? "Say what needs to change — the submitter sees exactly this" : "Give a reason — the submitter sees it"}</span>
          : needsMessage && <span className="form-hint">The submitter sees this note.</span>}
      </div>

      {action === "send-back" && (
        <fieldset className="section-chips">
          <legend className="form-label">Which parts should they look at? (optional)</legend>
          {REQUEST_SECTIONS.map((s) => (
            <label key={s.id} className={`section-chip${sections.includes(s.id) ? " on" : ""}`}>
              <input type="checkbox" checked={sections.includes(s.id)} onChange={() => toggle(s.id)} />
              {s.label}
            </label>
          ))}
        </fieldset>
      )}

      {failure && (
        <div className="error-msg" role="alert">
          ⚠ {failure.message}
          {failure.stale && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { void client.invalidateQueries({ queryKey: keys.projects }); dialog.current?.close(); }}>
              Reload
            </button>
          )}
        </div>
      )}

      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" className={`btn ${copy.danger ? "btn-danger" : "btn-primary"}`} disabled={mutation.isPending} onClick={submit}>
          {mutation.isPending ? "Working…" : copy.confirm}
        </button>
      </div>
    </dialog>
  );
}
