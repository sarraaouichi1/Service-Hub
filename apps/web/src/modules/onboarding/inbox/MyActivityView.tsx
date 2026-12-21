import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ACTIVITY_GROUPS, ACTIVITY_SUMMARY_DAYS, auditActionLabel,
  type ActivityEntry, type ActivityGroup, type ActivityScope, type ActivitySummary,
} from "@service-hub/shared";
import { AsyncSection } from "../../../components/AsyncSection";
import { Icon, PageHeader, StatCard } from "../../../design-system";
import { STATUS_COLOR, roleLabel } from "../../../data/display";
import type { ActivityFilters } from "../../../api";
import { useActivityPages } from "../../../queries";
import { ChangeList } from "../components/ChangeList";
import { byDay, clock, dayRange } from "./time";

const PAGE = 50;

type Filters = Omit<ActivityFilters, "scope" | "before" | "limit">;

const SCOPES: { id: ActivityScope; label: string }[] = [
  { id: "all", label: "Everything" },
  { id: "mine", label: "What I did" },
  { id: "others", label: "On my requests" },
];

/** The 30-day cards: each milestone in the colour of the status it leads to. */
const CARDS: { id: keyof ActivitySummary; label: string; tone: string; note: string }[] = [
  { id: "submitted", label: "Submitted", tone: STATUS_COLOR["sales-approval"], note: "Requests and changes sent in" },
  { id: "approved", label: "Approved", tone: STATUS_COLOR.approved, note: "Released to DevOps" },
  { id: "sent-back", label: "Sent back", tone: STATUS_COLOR["changes-requested"], note: "Returned for changes" },
  { id: "live", label: "Live", tone: STATUS_COLOR.onboarded, note: "Deployed or changes applied" },
];

/** "Submitted a request" → "submitted a request", to follow "You" or a name; "their profile" → "your profile" after "You". */
const predicate = (action: string, mine: boolean) => {
  const label = auditActionLabel(action);
  const lower = label.charAt(0).toLowerCase() + label.slice(1);
  return mine ? lower.replace(/\btheir\b/g, "your") : lower;
};

/**
 * A person's own timeline: what they did, and what others did to the requests
 * they work on — those they submitted, released, set up or sent back. Built
 * from the audit trail, so it can't disagree with it, and read-only.
 */
export function MyActivityView() {
  const [scope, setScope] = useState<ActivityScope>("all");
  const [draft, setDraft] = useState<Filters>({});
  const [filters, setFilters] = useState<Filters>({});
  const [failure, setFailure] = useState<string | null>(null);

  // Every page loaded so far, refetched together (see useActivityPages).
  const query = useActivityPages({ ...dayRange(filters), scope, limit: PAGE });

  // Search waits for a pause in typing.
  useEffect(() => {
    const timer = window.setTimeout(() => setFilters(draft), 300);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const pages = query.data?.pages;
  const entries = useMemo(() => pages?.flatMap((p) => p.entries) ?? [], [pages]);
  // Only the first page carries the summary.
  const summary = pages?.[0]?.summary;
  const set = (patch: Filters) => setDraft((d) => ({ ...d, ...patch }));

  const showOlder = () => query.fetchNextPage().then((r) => {
    if (r.isFetchNextPageError) setFailure(`Couldn't load older activity: ${r.error?.message}. Try again.`);
  });

  return (
    <div className="fade-in inbox">
      <PageHeader title="My activity" description="What you did, and what happened to the requests you work on: sent back, approved, live." />

      {summary && (
        <section className="activity-summary" aria-labelledby="activity-summary-title">
          <h2 id="activity-summary-title" className="activity-summary-title">
            Last {ACTIVITY_SUMMARY_DAYS} days · by you or on requests you work on
          </h2>
          <div className="stat-grid">
            {CARDS.map((c) => <StatCard key={c.id} label={c.label} value={summary[c.id]} tone={c.tone} note={c.note} />)}
          </div>
        </section>
      )}

      <div className="inbox-tabs" role="tablist" aria-label="Whose activity">
        {SCOPES.map((s) => (
          <button key={s.id} type="button" role="tab" aria-selected={scope === s.id}
            className={`inbox-tab${scope === s.id ? " active" : ""}`} onClick={() => setScope(s.id)}>{s.label}</button>
        ))}
      </div>

      <div className="audit-filters" role="search">
        <label className="audit-search">
          <Icon name="search" size={14} />
          <input className="form-input" placeholder="Search requests, people, notes…" value={draft.q ?? ""}
            aria-label="Search my activity" onChange={(e) => set({ q: e.target.value })} />
        </label>
        <select className="form-input" aria-label="Kind" value={draft.group ?? ""}
          onChange={(e) => set({ group: (e.target.value || undefined) as ActivityGroup | undefined })}>
          <option value="">Every kind</option>
          {ACTIVITY_GROUPS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
          <option value="other">Other</option>
        </select>
        <label className="audit-date">From <input type="date" className="form-input" value={draft.from ?? ""} onChange={(e) => set({ from: e.target.value })} /></label>
        <label className="audit-date">To <input type="date" className="form-input" value={draft.to ?? ""} onChange={(e) => set({ to: e.target.value })} /></label>
        {Object.values(draft).some(Boolean) && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft({})}>Clear</button>
        )}
      </div>

      {failure && <div className="notif-bar" role="alert">{failure}</div>}

      <AsyncSection query={query} label="activity">
        {() => entries.length === 0 ? (
          <div className="card data-table-empty">
            {Object.values(filters).some(Boolean) ? "Nothing matches these filters." : EMPTY[scope]}
          </div>
        ) : (
          <div className="card timeline">
            {byDay(entries).map(({ day, rows }) => (
              <section key={day} aria-label={day}>
                <h2 className="inbox-day">{day}</h2>
                <ol className="timeline-list">
                  {rows.map((e) => <Entry key={e.id} e={e} />)}
                </ol>
              </section>
            ))}
          </div>
        )}
      </AsyncSection>
      {query.hasNextPage && (
        <div className="audit-more">
          <button type="button" className="btn btn-secondary btn-sm" disabled={query.isFetchingNextPage} onClick={() => void showOlder()}>
            {query.isFetchingNextPage ? "Loading…" : "Show older activity"}
          </button>
        </div>
      )}
    </div>
  );
}

function Entry({ e }: { e: ActivityEntry }) {
  const about = e.projectId !== null
    ? (e.projectExists
      ? <Link to="/onboarding/projects/$id" params={{ id: String(e.projectId) }}>{e.targetName || `Request #${e.projectId}`}</Link>
      : <>{e.targetName || `Request #${e.projectId}`} <span className="text-muted">(deleted)</span></>)
    // An account entry is about the person themself: "You changed your profile · You" says nothing.
    : e.targetType === "account" ? null : e.targetName;
  return (
    <li className={`timeline-item group-${e.group}${e.mine ? " mine" : ""}`} data-action={e.action}>
      <div className="timeline-time mono small">{clock(e.createdAt)}</div>
      <div className="timeline-body">
        <div>
          {e.mine ? <strong>You</strong> : <><strong>{e.actorName}</strong>
            {e.actorRoles.length > 0 && <span className="activity-role">{e.actorRoles.map(roleLabel).join(", ")}</span>}</>}
          {" "}{predicate(e.action, e.mine)}
          {about && <> · {about}</>}
        </div>
        {e.summary && <div className="timeline-note">{e.group === "comments" ? `“${e.summary}”` : e.summary}</div>}
        <ChangeList changes={e.changes} created={e.action === "request.submitted" && !e.changes.some((c) => c.from)} />
      </div>
    </li>
  );
}

const EMPTY: Record<ActivityScope, string> = {
  all: "Nothing yet. What you do in the hub, and what happens to your requests, will show here.",
  mine: "You haven't done anything in the hub yet.",
  others: "Nobody has acted on your requests yet.",
};
