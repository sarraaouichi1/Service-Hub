import { useEffect, useRef, useState } from "react";
import type { Invitation } from "../../../api";
import { Icon } from "../../../components/Icon";

/**
 * Shown after a user is created (or a pending user gets a new link). Email
 * isn't wired up yet, so this is how the link reaches the new person: the
 * administrator copies it and sends it themselves. The link is shown once —
 * only its fingerprint is stored, so it can't be looked up again later.
 */
export function InvitationDialog({ name, email, invitation, onClose, kind = "invitation" }: {
  name: string; email: string; invitation: Invitation; onClose: () => void;
  /** "reset": a password reset link for an active account (v1.18). */
  kind?: "invitation" | "reset";
}) {
  const reset = kind === "reset";
  const link = `${window.location.origin}${invitation.activationPath}`;
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied("ok"); } catch { setCopied("failed"); }
  };

  return (
    <dialog ref={dialog} className="modal" onClose={onClose} aria-labelledby="invite-title">
      <div className="modal-head">
        <div className="icon-tile sm success"><Icon name="check" size={18} /></div>
        <div>
          <h2 id="invite-title" className="modal-title">{reset ? "Password reset link" : "User created"}</h2>
          <p className="modal-desc">
            {reset
              ? <>Copy this link and send it to {name} ({email}) only, for example in a Teams chat. It works once, until {new Date(invitation.expiresAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. Their current password keeps working until they use it; choosing a new one signs them out everywhere.</>
              : <>Copy this activation link and send it to {name} ({email}). It works once and expires on {new Date(invitation.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}.</>}
          </p>
        </div>
      </div>
      <div className="copy-field">
        <input className="form-input mono" readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label={reset ? "Password reset link" : "Activation link"} />
        <button type="button" className="btn btn-primary" onClick={() => void copy()}>
          <Icon name="copy" size={14} /> {copied === "ok" ? "Copied" : "Copy link"}
        </button>
      </div>
      {copied === "failed" && <div className="error-msg" role="alert">Your browser blocked clipboard access — select the link and copy it by hand.</div>}
      <p className="modal-note">
        <Icon name="info" size={13} /> {reset
          ? "Anyone with this link can set the password, so don't post it in a shared channel. Need another? The key button on the user's row creates a new one and voids this one."
          : "Invitation emails will be sent automatically once a mail service is connected. Lost the link? Use the envelope button on the user's row to create a new one."}
      </p>
      <div className="modal-actions">
        <button type="button" className="btn btn-secondary" onClick={() => dialog.current?.close()}>Done</button>
      </div>
    </dialog>
  );
}
