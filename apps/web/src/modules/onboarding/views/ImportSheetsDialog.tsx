import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SUPPORTED_SHEETS } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { ApiError } from "../../../api";
import * as api from "../../../api/resources";
import { keys, useProductLookup } from "../../../queries";
import { useOnboarding } from "../context/onboardingContext";

const MAX_FILES = 3;
const MAX_BYTES = 5 * 1024 * 1024;

/** A file's bytes as base64, for the JSON request. */
const base64 = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
  reader.onerror = () => reject(new Error(`Couldn't read ${file.name}`));
  reader.readAsDataURL(file);
});

/**
 * Filled-in S&B onboarding sheets → a new draft. The sheets are read first and
 * what they contain is shown — fields found, what wasn't taken and why — and
 * only then is the draft created, and opened in the form to check and submit.
 */
export function ImportSheetsDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const client = useQueryClient();
  const { openDraft } = useOnboarding();
  const productById = useProductLookup();
  const [files, setFiles] = useState<{ name: string; data: string }[]>([]);
  const [result, setResult] = useState<api.SheetImportResult | null>(null);
  const [failure, setFailure] = useState<{ message: string; sheets?: api.SheetImportResult["sheets"] } | null>(null);
  const [busy, setBusy] = useState<"reading" | "creating" | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  const choose = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const chosen = [...list];
    setResult(null);
    setFailure(null);
    if (chosen.length > MAX_FILES) { setFailure({ message: `Choose up to ${MAX_FILES} sheets — one per product.` }); return; }
    const tooBig = chosen.find((f) => f.size > MAX_BYTES);
    if (tooBig) { setFailure({ message: `${tooBig.name} is larger than 5 MB — that isn't an onboarding sheet.` }); return; }
    setBusy("reading");
    try {
      const read = await Promise.all(chosen.map(async (f) => ({ name: f.name, data: await base64(f) })));
      setFiles(read);
      setResult(await api.importSheets({ files: read }));
    } catch (e) {
      const body = e instanceof ApiError ? (e.body as { sheets?: api.SheetImportResult["sheets"] } | undefined) : undefined;
      setFailure({ message: (e as Error).message, sheets: body?.sheets });
    } finally {
      setBusy(null);
    }
  };

  const create = async () => {
    setBusy("creating");
    try {
      const made = await api.importSheets({ files, create: true });
      void client.invalidateQueries({ queryKey: keys.drafts, exact: true });
      dialog.current?.close();
      if (made.created) await openDraft(made.created.id);
    } catch (e) {
      setFailure({ message: (e as Error).message });
      setBusy(null);
    }
  };

  const sheets = result?.sheets ?? failure?.sheets ?? [];
  const warnings = (result?.notes ?? []).filter((n) => n.level === "warning");
  const infos = (result?.notes ?? []).filter((n) => n.level === "info");

  return (
    <dialog ref={dialog} className="modal import-dialog" onClose={onClose} aria-labelledby="import-title">
      <div className="modal-head">
        <div className="icon-tile sm"><Icon name="fileText" size={18} /></div>
        <div>
          <h2 id="import-title" className="modal-title">Import from Excel</h2>
          <p className="modal-desc">
            Start a draft from filled-in S&amp;B onboarding sheets: {SUPPORTED_SHEETS.map((s) => `${s.title} v${s.version}`).join(", ")}.
            Several sheets for the same operator become one draft. Nothing is submitted — you check the draft in the form first.
          </p>
        </div>
      </div>

      <label
        className={`import-drop${dragging ? " dragging" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); void choose(e.dataTransfer.files); }}>
        <input ref={input} type="file" accept=".xlsx,.xlsm" multiple className="sr-only" onChange={(e) => void choose(e.target.files)} />
        <Icon name="upload" size={20} />
        <span><strong>Choose sheets</strong> or drop them here</span>
        <span className="small text-muted">.xlsx or .xlsm, up to {MAX_FILES} — one per product. Macros are never run.</span>
      </label>

      {busy === "reading" && <p className="small text-muted" role="status">Reading the sheets…</p>}

      {sheets.length > 0 && (
        <ul className="import-files" aria-label="Sheets">
          {sheets.map((s) => (
            <li key={s.file} className={"error" in s ? "bad" : "ok"}>
              <Icon name={"error" in s ? "alert" : "check"} size={14} />
              <span className="import-file-name">{s.file}</span>
              <span className="small">{"error" in s ? s.error : `${s.title} v${s.version} · ${s.filled} fields`}</span>
            </li>
          ))}
        </ul>
      )}

      {result && (
        <section className="import-summary" aria-labelledby="import-draft-title">
          <h3 id="import-draft-title">{result.draft.title}</h3>
          <div className="small text-muted">
            {[result.draft.products.map((p) => productById[p]?.name ?? p).join(", "), result.draft.country, result.draft.opId && `Operator ID ${result.draft.opId}`,
              `${result.draft.cellComputers} cell computer${result.draft.cellComputers === 1 ? "" : "s"}`, `${result.draft.facilities} car park${result.draft.facilities === 1 ? "" : "s"}`]
              .filter(Boolean).join(" · ")}
          </div>
          {warnings.length > 0 && (
            <>
              <h4 className="import-notes-title warn">Check in the form ({warnings.length})</h4>
              <ul className="import-notes">{warnings.map((n, i) => <li key={i}>{n.message}{n.cell && <span className="mono text-muted"> · {n.cell}</span>}</li>)}</ul>
            </>
          )}
          {infos.length > 0 && (
            <details className="import-info">
              <summary>Not imported, or changed on the way ({infos.length})</summary>
              <ul className="import-notes">{infos.map((n, i) => <li key={i}>{n.message}{n.cell && <span className="mono text-muted"> · {n.cell}</span>}</li>)}</ul>
            </details>
          )}
        </section>
      )}

      {failure && <div className="error-msg" role="alert">⚠ {failure.message}</div>}

      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={() => dialog.current?.close()}>Cancel</button>
        {result && (
          <button type="button" className="btn btn-ghost" onClick={() => input.current?.click()}>Choose other sheets</button>
        )}
        <button type="button" className="btn btn-primary" disabled={!result || busy !== null} onClick={() => void create()}>
          {busy === "creating" ? "Creating…" : <>Create draft &amp; open it <Icon name="arrowRight" size={14} /></>}
        </button>
      </div>
    </dialog>
  );
}
