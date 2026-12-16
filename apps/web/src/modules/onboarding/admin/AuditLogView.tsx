import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { auditActionLabel, buildXlsx, changeLines, type AuditEntry, type UserRole } from "@service-hub/shared";
import { AsyncSection } from "../../../components/AsyncSection";
import { Icon } from "../../../components/Icon";
import { ROLE_LABELS, roleLabel } from "../../../data/display";
import { listAuditLog, type AuditFilters } from "../../../api";
import { useAuditLog } from "../../../queries";
import { ChangeList } from "../components/ChangeList";

/** The filter's areas: the part of an action before the dot. */
const AREAS: { value: string; label: string }[] = [
  { value: "", label: "Everything" },
  { value: "request", label: "Requests" },
  { value: "account", label: "Sign-ins and accounts" },
  { value: "user", label: "User management" },
  { value: "customer", label: "Customers" },
  { value: "rule", label: "Validation rules" },
  { value: "template", label: "Country templates" },
  { value: "settings", label: "Platform settings" },
  { value: "account-manager", label: "Account managers" },
  { value: "messaging", label: "Email and Teams" },
  { value: "draft", label: "Excel imports" },
  { value: "patch", label: "Patch Management" },
];

const PAGE = 100;
const EXPORT_LIMIT = 5000;

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", {
  year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});

/**
 * The audit trail: who did what, when, in which role, and exactly what
 * changed — every request step, file action, administrator change and
 * sign-in. Read-only: nothing in the hub edits or removes an entry.
 */
export function AuditLogView() {
  const [draft, setDraft] = useState<AuditFilters>({});
  const [filters, setFilters] = useState<AuditFilters>({});
  // Older pages, loaded with "Show older"; reset whenever the filters change.
  const [older, setOlder] = useState<AuditEntry[]>([]);
  const [olderMore, setOlderMore] = useState<boolean | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  // The days picked are the person's own: send their start and end as instants.
  const sent = toInstants(filters);
  const query = useAuditLog({ ...sent, limit: PAGE });

  // Typing in the search box filters after a pause, not on every key.
  useEffect(() => {
    const timer = window.setTimeout(() => { setFilters(draft); setOlder([]); setOlderMore(null); }, 300);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const entries = useMemo(() => [...(query.data?.entries ?? []), ...older], [query.data, older]);
  const more = olderMore ?? query.data?.more ?? false;
  const set = (patch: AuditFilters) => setDraft((d) => ({ ...d, ...patch }));

  const showOlder = async () => {
    const last = entries.at(-1);
    if (!last) return;
    setLoadingOlder(true);
    try {
      const page = await listAuditLog({ ...sent, limit: PAGE, before: last.id });
      setOlder((o) => [...o, ...page.entries]);
      setOlderMore(page.more);
    } finally {
      setLoadingOlder(false);
    }
  };

  const exportExcel = async () => {
    setExporting("Preparing…");
    try {
      const { entries: rows, more: truncated } = await listAuditLog({ ...sent, limit: EXPORT_LIMIT });
      const bytes = buildXlsx({
        name: "Audit log",
        columns: [
          { header: "When", width: 20 }, { header: "Who", width: 24 }, { header: "Role", width: 18 },
          { header: "Action", width: 30 }, { header: "About", width: 34 }, { header: "Details", width: 48 },
          { header: "What changed", width: 80 }, { header: "Address", width: 16 },
        ],
        rows: rows.map((e) => [
          new Date(e.createdAt), e.actorName, e.actorRoles.map(roleLabel).join(", "), auditActionLabel(e.action),
          e.targetName || e.targetId, e.summary, changeLines(e.changes).join("\n"), e.ip ?? "",
        ]),
      });
      const blob = new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `service-hub-audit-log-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExporting(truncated ? `Exported the newest ${rows.length} entries — narrow the dates for the rest` : `Exported ${rows.length} entries`);
    } catch (error) {
      setExporting(`Export failed: ${(error as Error).message}. Try again.`);
    }
  };

  return (
    <div className="fade-in audit-log">
      <div className="page-header audit-header">
        <div>
          <div className="page-title">Audit log</div>
          <div className="page-desc">Who did what and when, in which role, and exactly what changed. Entries can't be edited or removed.</div>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void exportExcel()} disabled={exporting === "Preparing…"}>
          <Icon name="download" size={14} /> Export to Excel
        </button>
      </div>
      {exporting && <div className="audit-export-note" role="status">{exporting}</div>}

      <div className="audit-filters" role="search">
        <label className="audit-search">
          <Icon name="search" size={14} />
          <input className="form-input" placeholder="Search people, requests, details…" value={draft.q ?? ""}
            aria-label="Search the audit log" onChange={(e) => set({ q: e.target.value })} />
        </label>
        <select className="form-input" aria-label="Area" value={draft.area ?? ""} onChange={(e) => set({ area: e.target.value })}>
          {AREAS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
        <select className="form-input" aria-label="Role" value={draft.role ?? ""} onChange={(e) => set({ role: e.target.value })}>
          <option value="">Any role</option>
          {(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
        </select>
        <label className="audit-date">From <input type="date" className="form-input" value={draft.from ?? ""} onChange={(e) => set({ from: e.target.value })} /></label>
        <label className="audit-date">To <input type="date" className="form-input" value={draft.to ?? ""} onChange={(e) => set({ to: e.target.value })} /></label>
        {Object.values(draft).some(Boolean) && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft({})}>Clear</button>
        )}
      </div>

      <AsyncSection query={query} label="audit log">
        {() => entries.length === 0 ? (
          <div className="empty-state">Nothing matches these filters.</div>
        ) : (
          <div className="admin-table audit-table">
            <div className="admin-table-head"><div>When</div><div>Who</div><div>What</div><div>Details</div></div>
            {entries.map((e) => (
              <div key={e.id} className="admin-table-row" data-action={e.action}>
                <div className="audit-when mono small">{when(e.createdAt)}</div>
                <div>
                  <div className="strong">{e.actorName}</div>
                  {e.actorRoles.length > 0 && <div className="small text-muted">{e.actorRoles.map(roleLabel).join(", ")}</div>}
                </div>
                <div>
                  <div className={`audit-action area-${e.action.split(".")[0]}`}>{auditActionLabel(e.action)}</div>
                  {/* "Signed in · Kai" under "Kai" says nothing: the target shows when it isn't the person. */}
                  {(e.projectId || (e.targetId !== e.actorId && (e.targetName || e.targetId))) && <div className="small">
                    {e.projectId && e.projectExists !== false
                      ? <Link to="/onboarding/projects/$id" params={{ id: String(e.projectId) }}>{e.targetName || `Request #${e.projectId}`}</Link>
                      : <>{e.targetName || e.targetId}{e.projectId ? <span className="text-muted"> (deleted)</span> : null}</>}
                  </div>}
                </div>
                <div className="audit-details">
                  {e.summary && <div className="small">{e.summary}</div>}
                  <ChangeList changes={e.changes} created={e.action === "request.submitted" && !e.changes.some((c) => c.from)} />
                </div>
              </div>
            ))}
          </div>
        )}
      </AsyncSection>
      {more && (
        <div className="audit-more">
          <button type="button" className="btn btn-secondary btn-sm" disabled={loadingOlder} onClick={() => void showOlder()}>
            {loadingOlder ? "Loading…" : "Show older entries"}
          </button>
        </div>
      )}
    </div>
  );
}

/** A picked day's start and end in the person's time zone, as the API expects them. */
function toInstants(filters: AuditFilters): AuditFilters {
  const day = (date: string | undefined, end: boolean) => {
    if (!date) return undefined;
    const at = new Date(`${date}T00:00:00`);
    if (end) {
      at.setDate(at.getDate() + 1);
      at.setMilliseconds(-1);
    }
    return at.toISOString();
  };
  return { ...filters, from: day(filters.from, false), to: day(filters.to, true) };
}
