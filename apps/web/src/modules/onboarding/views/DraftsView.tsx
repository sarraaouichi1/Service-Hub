import { useState } from "react";
import { REQUEST_SECTIONS, type DraftSummary } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { AsyncSection } from "../../../components/AsyncSection";
import { PageHeader } from "../../../design-system";
import { useDeleteDraft, useDrafts, useProductLookup } from "../../../queries";
import { useOnboarding } from "../context/onboardingContext";
import { formatWhen } from "../requests/formatWhen";
import { ImportSheetsDialog } from "./ImportSheetsDialog";

/**
 * Everything the signed-in person is still filling in. Several sites can be
 * under way at once: starting a new onboarding adds a draft here and never
 * replaces one.
 */
export function DraftsView() {
  const drafts = useDrafts();
  const { startNewOnboarding } = useOnboarding();
  const [importing, setImporting] = useState(false);
  return (
    <div className="fade-in">
      <PageHeader
        title="My drafts"
        description="Requests you are still filling in. Work on several at once — a new onboarding adds a draft and keeps the others."
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setImporting(true)}>
              <Icon name="upload" size={14} /> Import from Excel
            </button>
            <button type="button" className="btn btn-primary" onClick={startNewOnboarding}>
              <Icon name="plus" size={14} /> New onboarding
            </button>
          </>
        }
      />
      <AsyncSection query={drafts} label="your drafts">
        {({ drafts: list, limit }) => list.length === 0 ? (
          <div className="empty-panel drafts-empty">
            <Icon name="fileText" size={22} />
            <div>
              <strong>No drafts.</strong> A request you start and save — or that is saved for you when you choose its product — waits here until you submit it.
              Already have the request in an S&amp;B onboarding sheet? <button type="button" className="link-button" onClick={() => setImporting(true)}>Import it from Excel</button>.
            </div>
          </div>
        ) : (
          <>
            <div className="drafts-grid">
              {list.map((d) => <DraftCard key={d.id} draft={d} />)}
            </div>
            <p className="text-muted small drafts-foot">
              {list.length} of {limit} drafts. A submitted draft becomes a request and leaves this list.
            </p>
          </>
        )}
      </AsyncSection>
      {importing && <ImportSheetsDialog onClose={() => setImporting(false)} />}
    </div>
  );
}

function DraftCard({ draft: d }: { draft: DraftSummary }) {
  const { openDraft, forgetDraft, activeDraftId } = useOnboarding();
  const productById = useProductLookup();
  const [confirming, setConfirming] = useState(false);
  const [opening, setOpening] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const remove = useDeleteDraft({
    onSuccess: () => forgetDraft(d.id),
    onError: (e) => { setFailure(e.message); setConfirming(false); },
  });
  const done = d.sectionsDone.filter(Boolean).length;
  const products = d.products.map((id) => productById[id]?.name ?? id);
  const open = async () => {
    setOpening(true);
    try { await openDraft(d.id); } catch (e) { setFailure((e as Error).message); setOpening(false); }
  };

  return (
    <article className={`draft-card${d.ready ? " ready" : ""}`} aria-labelledby={`draft-${d.id}`}>
      <div className="draft-card-top">
        {d.ready
          ? <span className="badge badge-approved"><Icon name="check" size={11} /> Ready to submit</span>
          : <span className="badge badge-progress">{done} of {d.sectionsDone.length} parts complete</span>}
        {activeDraftId === d.id && <span className="badge badge-outline">Open in the form</span>}
        <span className="text-muted small draft-card-saved">Saved {formatWhen(d.updatedAt)}</span>
      </div>
      <h2 id={`draft-${d.id}`} className="draft-card-title">{d.title}</h2>
      <div className="text-muted small">
        {[d.country, d.opId && `Operator ID ${d.opId}`, d.cellComputers ? `${d.cellComputers} cell computer${d.cellComputers === 1 ? "" : "s"}` : "", d.facilities ? `${d.facilities} car park${d.facilities === 1 ? "" : "s"}` : ""]
          .filter(Boolean).join(" · ") || "Nothing entered yet"}
      </div>
      {products.length > 0 && <div className="small">{products.join(", ")}</div>}
      {d.origin && <div className="small text-muted"><Icon name="fileText" size={12} /> Imported from {d.origin}</div>}
      <ol className="draft-progress" aria-label="Parts of the request">
        {REQUEST_SECTIONS.map((s, i) => (
          <li key={s.id} className={d.sectionsDone[i] ? "done" : ""} title={`${s.label}: ${d.sectionsDone[i] ? "complete" : "still to do"}`}>
            <span className="sr-only">{s.label}: {d.sectionsDone[i] ? "complete" : "still to do"}</span>
          </li>
        ))}
      </ol>
      {failure && <div className="error-msg" role="alert">⚠ {failure}</div>}
      <div className="draft-card-actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={opening} onClick={() => void open()}>
          {opening ? "Opening…" : d.ready ? "Review & submit" : "Continue"} <Icon name="arrowRight" size={13} />
        </button>
        {confirming ? (
          <span className="draft-confirm" role="group" aria-label="Confirm deletion">
            Delete this draft?
            <button type="button" className="btn btn-danger btn-sm" disabled={remove.isPending} onClick={() => remove.mutate(d.id)}>
              {remove.isPending ? "Deleting…" : "Delete"}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirming(false)}>Keep</button>
          </span>
        ) : (
          <button type="button" className="btn btn-ghost btn-sm btn-danger-text" onClick={() => setConfirming(true)}>Delete</button>
        )}
      </div>
    </article>
  );
}
