import { useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ATTACHMENT_KINDS, MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, attachmentKind, fileExtension, type AttachmentKind } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { ApiError } from "../../../api";
import * as api from "../../../api/resources";
import { keys, useAttachments } from "../../../queries";
import { base64, formatBytes } from "../../../lib/fileData";

interface Props {
  /** Where the files live; null for a draft that hasn't been saved yet. */
  owner: api.AttachmentOwner | null;
  /** Saves a not-yet-saved draft so the first file has somewhere to go. */
  ensureOwner?: () => Promise<api.AttachmentOwner>;
  /** Whether files may be added (a request's own answer comes from the server). */
  canAdd?: boolean;
  title?: string;
}

/**
 * The files that go with a request — logo, PSP key file, contract. Used on the
 * forms (attached to the draft) and on the request page (attached to the request).
 * The extension and size are checked here only to save a round trip; the
 * server checks both again, and the file's signature.
 */
export function AttachmentsPanel({ owner, ensureOwner, canAdd, title = "Files" }: Props) {
  const client = useQueryClient();
  const list = useAttachments(owner);
  const [kind, setKind] = useState<AttachmentKind>("logo");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const kindId = useId();

  const files = list.data?.attachments ?? [];
  const mayAdd = (canAdd ?? list.data?.canUpload ?? true) && files.length < MAX_ATTACHMENTS;
  const meta = attachmentKind(kind)!;

  // On a request, adding, removing and downloading a key file are steps in its history.
  const refreshHistory = () => {
    if (owner && "projectId" in owner) void client.invalidateQueries({ queryKey: [...keys.projectEvents(owner.projectId)] });
  };
  const refresh = async (o: api.AttachmentOwner) => {
    await client.invalidateQueries({ queryKey: [...keys.attachments(o)] });
    refreshHistory();
  };

  async function add(file: File) {
    setError("");
    const ext = fileExtension(file.name);
    if (!(meta.extensions as readonly string[]).includes(ext)) {
      setError(`A ${meta.label.toLowerCase()} must be ${meta.extensions.map((e) => `.${e}`).join(", ")} — ${file.name} isn't.`);
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) { setError(`${file.name} is ${formatBytes(file.size)}; the limit is 10 MB.`); return; }
    if (file.size === 0) { setError(`${file.name} is empty.`); return; }
    setBusy(true);
    try {
      const target = owner ?? (await ensureOwner?.());
      if (!target) throw new Error("Save the draft first, then add files.");
      await api.uploadAttachment({ owner: target, kind, name: file.name, data: await base64(file) });
      await refresh(target);
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "The file couldn't be uploaded. Try again.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function remove(id: number, name: string) {
    if (!owner) return;
    setError("");
    try {
      await api.deleteAttachment(id);
      await refresh(owner);
    } catch (e) {
      setError(e instanceof Error ? e.message : `${name} couldn't be removed. Try again.`);
    }
  }

  return (
    <section className="attachments" aria-labelledby={`${kindId}-title`}>
      <div className="attachments-head">
        <h3 id={`${kindId}-title`} className="admin-section-title"><Icon name="fileText" size={15} /> {title}</h3>
        <span className="attachments-count">{files.length} / {MAX_ATTACHMENTS}</span>
      </div>

      {list.isError && <p className="error-msg" role="alert">The files couldn't be listed. <button type="button" className="btn btn-ghost btn-sm" onClick={() => void list.refetch()}>Try again</button></p>}
      {files.length === 0 && !list.isLoading && !list.isError && <p className="attachments-empty">No files yet.</p>}

      {files.length > 0 && (
        <ul className="attachments-list">
          {files.map((f) => (
            <li key={f.id} className="attachment-row">
              <Icon name={f.restricted ? "lock" : "fileText"} size={15} />
              <div className="attachment-main">
                {f.canDownload
                  ? <a href={api.attachmentUrl(f.id)} download={f.name} className="attachment-name"
                      // The download itself is a plain link; the server logs it, so look again shortly after.
                      onClick={f.restricted ? () => window.setTimeout(refreshHistory, 800) : undefined}>{f.name}</a>
                  : <span className="attachment-name" title="Only whoever uploaded it and DevOps can download a credential">{f.name}</span>}
                <span className="attachment-meta">
                  {attachmentKind(f.kind)?.label ?? f.kind} · {formatBytes(f.size)} · {f.uploadedByName}
                  {f.restricted && <span className="attachment-badge">Credential</span>}
                </span>
              </div>
              {f.canDelete && (
                <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove ${f.name}`} onClick={() => void remove(f.id, f.name)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {mayAdd && (
        <div className="attachments-add">
          <label htmlFor={kindId} className="attachments-kind-label">Type</label>
          <select id={kindId} className="form-select attachments-kind" value={kind} onChange={(e) => setKind(e.target.value as AttachmentKind)}>
            {ATTACHMENT_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
          <label className={`btn btn-secondary btn-sm${busy ? " disabled" : ""}`}>
            <Icon name="upload" size={13} /> {busy ? "Uploading…" : "Add file"}
            <input ref={input} type="file" className="sr-only" disabled={busy}
              accept={meta.extensions.map((e) => `.${e}`).join(",")}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void add(f); }} />
          </label>
          <span className="attachments-hint">{meta.hint}. Up to 10 MB.</span>
        </div>
      )}
      {!mayAdd && files.length >= MAX_ATTACHMENTS && <p className="attachments-hint">{MAX_ATTACHMENTS} files at most — remove one to add another.</p>}
      {error && <p className="error-msg" role="alert">{error}</p>}
    </section>
  );
}
