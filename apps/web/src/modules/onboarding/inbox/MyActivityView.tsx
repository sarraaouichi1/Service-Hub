import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ACTIVITY_GROUPS, ACTIVITY_SUMMARY_DAYS, auditActionLabel,
  type ActivityEntry, type ActivityGroup, type ActivityScope, type ActivitySummary,
} from "@service-hub/shared";
import { AsyncSection } from "../../../components/AsyncSection";
import { Icon, PageHeader, StatCard } from "../../../design-system";
import { STATUS_COLOR, roleLabel } from "../../../data/display";
import { listActivity, type ActivityFilters } from "../../../api";
import { useActivity } from "../../../queries";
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
const CARDS: { id: keyof ActivitySummary; label: string; tone: string }[] = [
  { id: "submitted", label: "Submitted", tone: STATUS_COLOR["sales-approval"] },
  { id: "approved", label: "Approved", tone: STATUS_COLOR.approved },
  { id: "sent-back", label: "Sent back", tone: STATUS_COLOR["changes-requested"] },
  { id: "live", label: "Live", tone: STATUS_COLOR.onboarded },
];

/** "Submitted a request" → "submitted a request", to follow "You" or a name. */
const predicate = (action: string) => {
  const label = auditActionLabel(action);
  return label.charAt(0).toLowerCase() + label.slice(1);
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
  const [older, setOlder] = useState<ActivityEntry[]>([]);
  const [olderMore, setOlderMore] = useState<boolean | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const sent = { ...dayRange(filters), scope };
  const query = useActivity({ ...sent, limit: PAGE });

  // Every change of filter or scope starts the list afresh; search waits for a pause in typing.
  const restart = () => { setOlder([]); setOlderMore(null); };
  useEffect(() => {
    const timer = window.setTimeout(() => { setFilters(draft); restart(); }, 300);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const fresh = query.data?.entries;
  const entries = useMemo(() => [...(fresh ?? []), ...older], [fresh, older]);
  const more = olderMore ?? query.data?.more ?? false;
  const summary = query.data?.summary;
  const set = (patch: Filters) => setDraft((d) => ({ ...d, ...patch }));

  const showOlder = async () => {
    const last = entries.at(-1);
    if (!last) return;
    setLoadingOlder(true);
    try {
      const page = await listActivity({ ...sent, limit: PAGE, before: last.id });
      setOlder((o) => [...o, ...page.entries]);
      setOlderMore(page.more);
    } catch (e) {
      setFailure(`Couldn't load older activity: ${(e as Error).message}. Try again.`);
    } finally {
      setLoadingOlder(false);
    }
  };

  return (
    <div className="fade-in inbox">
      <PageHeader title="My activity" description="What you did, and what happened to the requests you work on: sent back, approved, live." />

      {summary && (
        <div className="stat-grid activity-summary" aria-label={`The last ${ACTIVITY_SUMMARY_DAYS} days`}>
          {CARDS.map((c) => (
            <StatCard key={c.id} label={c.label} value={summary[c.id]} tone={c.tone} note={`Last ${ACTIVITY_SUMMARY_DAYS} days`} />
          ))}
        </div>
      )}

      <div className="inbox-tabs" role="tablist" aria-label="Whose activity">
        {SCOPES.map((s) => (
          <button key={s.id} type="button" role="tab" aria-selected={scope === s.id}
            className={`inbox-tab${scope === s.id ? " active" : ""}`} onClick={() => { setScope(s.id); restart(); }}>{s.label}</button>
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
      {more && (
        <div className="audit-more">
          <button type="button" className="btn btn-secondary btn-sm" disabled={loadingOlder} onClick={() => void showOlder()}>
            {loadingOlder ? "Loading…" : "Show older activity"}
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
    : e.targetName;
  return (
    <li className={`timeline-item group-${e.group}${e.mine ? " mine" : ""}`} data-action={e.action}>
      <div className="timeline-time mono small">{clock(e.createdAt)}</div>
      <div className="timeline-body">
        <div>
          {e.mine ? <strong>You</strong> : <><strong>{e.actorName}</strong>
            {e.actorRoles.length > 0 && <span className="activity-role">{e.actorRoles.map(roleLabel).join(", ")}</span>}</>}
          {" "}{predicate(e.action)}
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
