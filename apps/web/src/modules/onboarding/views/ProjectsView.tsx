import { Fragment, useMemo, useState } from "react";
import { processStage } from "@service-hub/shared";
import { useOpenProject } from "../requests/useOpenProject";
import { ConfigurationLink } from "../components/ConfigurationLink";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import {
  DEFAULT_PROJECTS_VIEW, PROJECT_COLUMNS, PROJECT_GROUP_BY, applyProjectsView, filterOptions, parseProducts,
  type ProjectColumnId, type ProjectFilterKey, type ProjectGroupBy, type ProjectLabels,
} from "@service-hub/shared";
import { STATUS_COLOR, STATUS_MAP, progressPct } from "../../../data/display";
import { Icon } from "../../../components/Icon";
import { AsyncSection } from "../../../components/AsyncSection";
import { useDrafts, useProductLookup, useProjects, usePsps } from "../../../queries";
import { Can } from "../../auth/Can";
import { useAuth } from "../../auth/useAuth";
import { matchesStatus, projectFocusFor, type StatusFilter } from "../../../data/roleFocus";
import { StatusBadge } from "../../../components/StatusBadge";
import { clickable } from "../../../components/clickable";
import { formatSavedAt } from "../context/formatSavedAt";
import { useOnboarding } from "../context/onboardingContext";
import { ColumnMenu, FilterMenu } from "../projects/ProjectsMenus";
import { exportProjectsToExcel } from "../projects/exportProjects";
import { useProjectsTableView } from "../projects/useProjectsTableView";
import type { Project, ProjectStatus } from "../../../types";

/** Status chips. `value` is the `status` search param written to the URL, so dashboard links can land on one. */
const PROJECT_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "progress", label: "In Progress" },
  { value: "review", label: "Pending Review" },
  { value: "sales-approval", label: "Delivery Check" },
  { value: "changes-requested", label: "Changes requested" },
  { value: "approved", label: "Ready for deployment" },
  { value: "onboarded", label: "Onboarded" },
  { value: "rejected", label: "Rejected" },
  { value: "withdrawn", label: "Withdrawn" },
];

/** Statuses only the earliest requests have; their chips show only while such a request exists. */

const FILTERS: { key: ProjectFilterKey; label: string }[] = [
  { key: "product", label: "Product" },
  { key: "partner", label: "Partner" },
  { key: "country", label: "Country" },
  { key: "psp", label: "PSP" },
  { key: "accountManager", label: "Account manager" },
];

const GROUP_LABELS: Record<ProjectGroupBy, string> = {
  none: "No grouping", product: "Product", partner: "Partner", country: "Country", psp: "PSP",
  accountManager: "Account manager", status: "Status",
};

/** Grid track per column; the table scrolls sideways rather than squeezing them. */
const TRACK: Record<ProjectColumnId, string> = {
  name: "minmax(180px, 2fr)", product: "minmax(150px, 1.4fr)", partner: "minmax(110px, 1.1fr)",
  country: "minmax(70px, .6fr)", psp: "minmax(90px, .9fr)", accountManager: "minmax(130px, 1fr)", salesOrderNumber: "minmax(120px, 1fr)", purchaseNumber: "minmax(120px, 1fr)",
  status: "minmax(175px, 1.2fr)", progress: "minmax(110px, 1fr)", pm: "minmax(120px, 1fr)",
  createdAt: "minmax(100px, .9fr)", onboardedAt: "minmax(110px, .9fr)", contractValidUntil: "minmax(130px, 1fr)",
  updatedAt: "minmax(110px, .9fr)",
};

const route = getRouteApi("/onboarding/projects");

const formatDate = (iso: string) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—";

/** The last column: the View button. */
const ACTIONS_TRACK = 72;

export function ProjectsView() {
  const navigate = useNavigate();
  const { status, q } = route.useSearch();
  const { startNewOnboarding: requestNewOnboarding } = useOnboarding();
  const drafts = useDrafts().data?.drafts ?? [];
  const projects = useProjects();
  const productById = useProductLookup();
  const psps = usePsps();
  const { view, update, reset, status: saveStatus } = useProjectsTableView();
  const [exported, setExported] = useState<string | null>(null);

  const { can } = useAuth();
  const focus = projectFocusFor(can);
  const labels: ProjectLabels = useMemo(() => ({
    productName: (id) => productById[id]?.name ?? id,
    pspName: (v) => psps.data?.find((p) => p.id === v || p.name.toLowerCase() === v.toLowerCase())?.name ?? v,
    statusLabel: (s) => focus.statusLabels?.[s as ProjectStatus] ?? STATUS_MAP[s as ProjectStatus]?.label ?? s,
  }), [productById, psps.data, focus]);

  const openProject = useOpenProject();

  // Sales and DevOps see what they work on, not the whole pipeline (roleFocus.ts).
  const all = useMemo(() => (projects.data ?? []).filter(focus.includes), [projects.data, focus]);
  const needle = (q ?? "").trim().toLowerCase();
  const groups = useMemo(() => applyProjectsView(
    all.filter(p =>
      matchesStatus(p, status) &&
      (needle === "" || [p.name, p.partner, p.pm, p.salesOrderNumber ?? "", p.purchaseNumber ?? ""].some(v => v.toLowerCase().includes(needle)))),
    view, labels, focus.first,
  ), [all, status, needle, view, labels, focus]);
  const shownCount = groups.reduce((n, g) => n + g.projects.length, 0);

  const columns = PROJECT_COLUMNS.filter(c => view.columns.includes(c.id));
  const grid = `${columns.map(c => TRACK[c.id]).join(" ")} ${ACTIONS_TRACK}px`;
  // Tracks, the 8px gaps between them and the row's padding. Leaving out the
  // gaps let rows overflow their own box, and the pinned button with them.
  const minWidth = columns.reduce((n, c) => n + parseInt(TRACK[c.id].match(/\d+/)![0], 10), ACTIONS_TRACK) + 8 * columns.length + 36;
  const activeFilters = FILTERS.reduce((n, f) => n + view.filters[f.key].length, 0);

  const sortBy = (column: ProjectColumnId) => update(v => ({
    ...v,
    // Ascending, then descending, then back to the list's natural order.
    sort: v.sort?.column !== column ? { column, dir: "asc" } : v.sort.dir === "asc" ? { column, dir: "desc" } : null,
  }));

  const showDraftRow = drafts.length > 0 && can("project:create") && (status === "all" || status === "draft");
  // A user with a fixed set of chips gets them in that order (Sales: All,
  // Delivery Check, Approved), not in the workflow order.
  const allFilters = [...PROJECT_FILTERS, ...(focus.extraFilters ?? [])];
  const filters = focus.chips
    ? [...focus.chips.map(v => allFilters.find(f => f.value === v)!), ...allFilters.filter(f => !focus.chips!.includes(f.value))]
    : [...PROJECT_FILTERS.slice(0, 1), ...(focus.extraFilters ?? []), ...PROJECT_FILTERS.slice(1)];

  const cell = (p: Project, id: ProjectColumnId) => {
    switch (id) {
      case "name":
        return (
          <div>
            <div className="pt-name">{p.name}</div>
            {!view.columns.includes("pm") && <div className="pt-sub">Requested by {p.pm}</div>}
            {/* Here, not in the last column: the table is often wider than the
                screen, and the way to a request's fields must never scroll away. */}
            <ConfigurationLink projectId={p.id} className="pt-config-link" />
          </div>
        );
      case "product":
        return (
          <div className="pt-pills">
            {parseProducts(p.product).map(pid => {
              const pc = productById[pid];
              return <span key={pid} className="pt-pill" style={{ background: pc?.bg ?? "var(--gray-100)", color: pc?.color ?? "var(--gray-400)" }}>{pc?.name ?? pid}</span>;
            })}
          </div>
        );
      case "status":
        return <StatusBadge project={p} focus={focus} />;
      case "progress":
        return (
          <div>
            <div className="pt-bar"><div style={{ width: `${progressPct(p)}%`, background: STATUS_COLOR[p.status] }} /></div>
            <div className="pt-sub">{processStage(p.status).text}</div>
          </div>
        );
      case "salesOrderNumber":
        return p.salesOrderNumber
          ? <span className="mono">{p.salesOrderNumber}</span>
          : <span className="pt-missing">{p.status === "sales-approval" ? "Awaiting ISA team" : "—"}</span>;
      case "purchaseNumber":
        return p.purchaseNumber ? <span className="mono">{p.purchaseNumber}</span> : <span className="pt-missing">—</span>;
      case "createdAt": case "updatedAt": case "onboardedAt": case "contractValidUntil": {
        const value = p[id];
        return <span>{value ? formatDate(String(value).slice(0, 10)) : "—"}</span>;
      }
      default: {
        const text = { partner: p.partner, country: (p.country ?? "").toUpperCase(), psp: p.psp ? labels.pspName(p.psp) : "", pm: p.pm, accountManager: p.accountManager ?? "" }[id];
        return <span>{text || "—"}</span>;
      }
    }
  };

  return (
  <div className="fade-in">
    <div className="page-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
      <div>
        <div className="page-title">All Projects</div>
        <div className="page-desc">{focus.description}</div>
      </div>
      <Can permission="project:create">
        <button className="btn btn-primary" onClick={requestNewOnboarding}>
          <Icon name="plus" /> New Onboarding
        </button>
      </Can>
    </div>

    {/* Status chips and search */}
    <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
      {/* Only chips that can match something here: a status nobody in this list has is a dead end. */}
      {filters.filter(f => status === f.value || (focus.chips ? focus.chips.includes(f.value) : f.value === "all" || all.some(p => matchesStatus(p, f.value)))).map(f => (
        <button key={f.value} type="button"
          onClick={() => navigate({ to: "/onboarding/projects", search: { status: f.value, q } })}
          style={{ padding: "5px 14px", borderRadius: 20, border: "1px solid", borderColor: status === f.value ? "var(--navy)" : "var(--gray-200)", fontSize: 12, fontWeight: 600, cursor: "pointer", background: status === f.value ? "var(--navy)" : "var(--color-surface)", color: status === f.value ? "var(--color-surface)" : "var(--gray-600)" }}>
          {f.label}
        </button>
      ))}
      <div style={{ marginLeft: "auto" }}>
        <input placeholder="Search projects or order no…" value={q ?? ""} aria-label="Search projects"
            onChange={e => navigate({ to: "/onboarding/projects", search: { status, q: e.target.value || undefined } })}
            style={{ padding: "6px 14px", border: "1.5px solid var(--gray-200)", borderRadius: 20, fontFamily: "var(--font)", fontSize: 13, outline: "none", width: 240, background: "var(--color-surface)", color: "var(--color-text)" }} />
      </div>
    </div>

    {/* Filters, grouping, columns, export */}
    <div className="projects-toolbar">
      <span className="toolbar-caption"><Icon name="list" size={14} /> Filter</span>
      {FILTERS.map(f => (
        <FilterMenu key={f.key} label={f.label} options={filterOptions(all, f.key, labels)} selected={view.filters[f.key]}
          onChange={next => update(v => ({ ...v, filters: { ...v.filters, [f.key]: next } }))} />
      ))}
      {activeFilters > 0 && (
        <button type="button" className="link-button"
          onClick={() => update(v => ({ ...v, filters: DEFAULT_PROJECTS_VIEW.filters }))}>
          Clear filters
        </button>
      )}
      <span className="toolbar-divider" />
      <label className="toolbar-select">
        <Icon name="layers" size={14} />
        <span>Group by</span>
        <select value={view.groupBy} aria-label="Group by"
          onChange={e => update(v => ({ ...v, groupBy: e.target.value as ProjectGroupBy }))}>
          {PROJECT_GROUP_BY.map(g => <option key={g} value={g}>{GROUP_LABELS[g]}</option>)}
        </select>
      </label>
      <div className="toolbar-end">
        <ColumnMenu visible={view.columns} saveStatus={saveStatus} onReset={reset}
          onToggle={id => update(v => ({ ...v, columns: v.columns.includes(id) ? v.columns.filter(c => c !== id) : [...v.columns, id] }))} />
        <button type="button" className="btn btn-secondary btn-sm" disabled={shownCount === 0}
          onClick={() => {
            const n = exportProjectsToExcel(groups, view.columns, view.groupBy, labels);
            setExported(`Exported ${n} project${n === 1 ? "" : "s"} to Excel`);
            window.setTimeout(() => setExported(null), 4000);
          }}>
          <Icon name="download" size={14} /> Export to Excel
        </button>
      </div>
    </div>
    {exported && <div className="toolbar-note" role="status">{exported}</div>}

    <div className="table-scroll">
    <div style={{ minWidth }}>
    <div className="pt-head" style={{ gridTemplateColumns: grid }}>
      {columns.map(c => {
        const sorted = view.sort?.column === c.id ? view.sort.dir : null;
        return (
          <button key={c.id} type="button" className={`pt-head-cell${sorted ? " sorted" : ""}`} onClick={() => sortBy(c.id)}
            aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"}
            title={`Sort by ${c.label}`}>
            {c.label}
            <span className={`pt-sort ${sorted ?? ""}`}><Icon name="chevronDown" size={12} /></span>
          </button>
        );
      })}
      <div />
    </div>
    <div className="pt-body">
      <AsyncSection query={projects} label="projects">
        {() => <>
      {/* The signed-in person's own drafts, so they are never lost from view. */}
      {showDraftRow && (
        <div className="draft-row" {...clickable(() => void navigate({ to: "/onboarding/drafts" }))}>
          <div>
            <div className="draft-row-title">{drafts.length === 1 ? drafts[0]!.title : `${drafts.length} drafts`}</div>
            <div className="draft-row-sub">
              {drafts.length === 1 ? "Your draft" : `Yours — latest ${drafts[0]!.title}`} · saved {formatSavedAt(drafts[0]!.updatedAt)}
            </div>
          </div>
          <span className="badge badge-draft">{drafts.length === 1 ? "Draft (yours)" : "Drafts (yours)"}</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={(e) => { e.stopPropagation(); void navigate({ to: "/onboarding/drafts" }); }}>
            My drafts <Icon name="arrowRight" size={13} />
          </button>
        </div>
      )}
      {groups.map(g => (
        <Fragment key={g.label || "all"}>
          {view.groupBy !== "none" && (
            <div className="pt-group" role="rowgroup" aria-label={`${GROUP_LABELS[view.groupBy]}: ${g.label}`}>
              <span className="pt-group-label">{g.label}</span>
              <span className="pt-group-count">{g.projects.length}</span>
            </div>
          )}
          {g.projects.map(p => (
            <div key={p.id} {...clickable(() => openProject(p))} className="pt-row table-row-hover" style={{ gridTemplateColumns: grid }}>
              {columns.map(c => <div key={c.id} className={`pt-cell pt-col-${c.id}`}>{cell(p, c.id)}</div>)}
              <div>
                <button className="btn btn-secondary" style={{ padding: "4px 10px", fontSize: 11 }} onClick={(e) => { e.stopPropagation(); openProject(p); }}>
                  View
                </button>
              </div>
            </div>
          ))}
        </Fragment>
      ))}
      {shownCount === 0 && !showDraftRow && (
        <div style={{ padding: 40, textAlign: "center", color: "var(--gray-400)", fontSize: 13 }}>
          No projects match the current filters.
          {activeFilters > 0 && <> <button type="button" className="link-button"
            onClick={() => update(v => ({ ...v, filters: DEFAULT_PROJECTS_VIEW.filters }))}>Clear filters</button></>}
        </div>
      )}
      </>}
      </AsyncSection>
    </div>
    </div>
    </div>
    <div className="pt-footer">Showing {shownCount} of {all.length} project{all.length === 1 ? "" : "s"}</div>
  </div>
  );
}
