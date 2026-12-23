import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  NOTIFICATION_ARCHIVE_DAYS, NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORY_LABELS, NOTIFICATION_VIEW_LABELS, NOTIFICATION_VIEWS, isOpenTask,
  type AppNotification, type NotificationView,
} from "@service-hub/shared";
import { AsyncSection } from "../../../components/AsyncSection";
import { Icon, PageHeader } from "../../../design-system";
import type { NotificationFilters } from "../../../api";
import { useMarkNotifications, useNotificationPages, useNotifications } from "../../../queries";
import { badgeCount } from "../../../data/display";
import { NotificationItem } from "./NotificationItem";
import { byDay, dayRange } from "./time";

const PAGE = 50;

type Filters = Omit<NotificationFilters, "view" | "before" | "limit">;

/**
 * Everything the hub has told this person, what waits for them first: it opens
 * on "Needs you" when something does. Filtered, and marked read or unread one
 * by one or (in Select mode) together. Notifications older than 90 days move
 * to Archived.
 */
export function NotificationsView() {
  const navigate = useNavigate();
  // The page opens where the work is: Needs you when something waits, else All.
  // That is decided ONCE, from the bell's counts. Deciding before they had
  // loaded drew All first and jumped to Needs you a moment later; following
  // the count afterwards moved the page away from what someone was reading
  // whenever a task came in.
  const bell = useNotifications({ limit: 10 });
  const [chosenView, setView] = useState<NotificationView | null>(null);
  const counted = bell.data?.counts;
  const [opening, setOpening] = useState<NotificationView | null>(null);
  // Set during render, once: React's way to record a value when it first arrives.
  if (!opening && counted) setOpening(counted.action ? "action" : "inbox");
  const view: NotificationView | null = chosenView ?? opening;
  const [selecting, setSelecting] = useState(false);
  const [draft, setDraft] = useState<Filters>({});
  const [filters, setFilters] = useState<Filters>({});
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [failure, setFailure] = useState<string | null>(null);

  // Every page loaded so far, refetched together (see useNotificationPages).
  const query = useNotificationPages({ ...dayRange(filters), view: view ?? "inbox", limit: PAGE }, { enabled: view !== null });
  const mark = useMarkNotifications();

  // A new filter or view is a new list: what was selected in the old one goes.
  const restart = () => setSelected(new Set());
  // Search waits for a pause in typing.
  useEffect(() => {
    const timer = window.setTimeout(() => { setFilters(draft); restart(); }, 300);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const pages = query.data?.pages;
  const rows = useMemo(() => pages?.flatMap((p) => p.notifications) ?? [], [pages]);
  const counts = pages?.[0]?.counts ?? bell.data?.counts;
  const set = (patch: Filters) => setDraft((d) => ({ ...d, ...patch }));

  const markAs = (body: { ids?: number[]; all?: boolean; read: boolean }) => {
    setFailure(null);
    mark.mutate(body, {
      onSuccess: () => { setSelected(new Set()); setSelecting(false); },
      onError: (e) => setFailure(`Couldn't update them: ${e.message}. Try again.`),
    });
  };

  const openOne = (n: AppNotification) => {
    if (!n.read) markAs({ ids: [n.id], read: true });
    if (n.link) void navigate({ to: n.link });
  };

  const showOlder = () => query.fetchNextPage().then((r) => {
    if (r.isFetchNextPageError) setFailure(`Couldn't load older notifications: ${r.error?.message}. Try again.`);
  });

  const tabCount: Partial<Record<NotificationView, number>> = { action: counts?.action, inbox: counts?.all, unread: counts?.unread };
  const pick = (v: NotificationView) => { setView(v); restart(); };
  // In All, what waits for this person is listed apart, above the days.
  const waiting = view === "inbox" ? rows.filter(isOpenTask) : [];
  const rest = view === "inbox" ? rows.filter((n) => !isOpenTask(n)) : rows;
  const dated = Boolean(draft.from || draft.to);
  const item = (n: AppNotification) => (
    <NotificationItem key={n.id} n={n} onOpen={openOne}
      selected={selected.has(n.id)} onSelect={selecting ? (on) => toggle(n.id, on) : undefined}
      onToggleRead={() => markAs({ ids: [n.id], read: !n.read })} />
  );
  const allSelected = rows.length > 0 && rows.every((n) => selected.has(n.id));
  const toggle = (id: number, on: boolean) => setSelected((s) => {
    const next = new Set(s);
    if (on) next.add(id); else next.delete(id);
    return next;
  });

  // An empty list is stated only once it is known to be empty: not while it is
  // refreshing, nor while the count above says something is there.
  const expected = view ? tabCount[view] : undefined;
  const stillLoading = query.isFetching || (!Object.values(filters).some(Boolean) && (expected ?? 0) > 0);
  const refreshingAny = query.isFetching || bell.isFetching;

  return (
    <div className="fade-in inbox">
      <PageHeader title="Notifications"
        description={`What the hub has told you about your requests and your work. After ${NOTIFICATION_ARCHIVE_DAYS} days a notification moves to Archived.`}
        actions={<>
          <button type="button" className="btn btn-secondary btn-sm" disabled={refreshingAny} onClick={() => { void bell.refetch(); void query.refetch(); }}>
            <span className={`spin-box${refreshingAny ? " spin" : ""}`}><Icon name="refresh" size={14} /></span> {refreshingAny ? "Refreshing…" : "Refresh"}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!counts?.unread || mark.isPending}
            onClick={() => markAs({ all: true, read: true })}>
            <Icon name="check" size={14} /> Mark all read
          </button>
        </>} />

      <div className="inbox-summary">
        <button type="button" className={`inbox-stat waiting${counts?.action ? " has" : ""}`} onClick={() => pick("action")}>
          <span className="inbox-stat-label">Waiting for you</span><span className="inbox-stat-value">{counts?.action ?? "–"}</span>
        </button>
        <button type="button" className="inbox-stat" onClick={() => pick("unread")}>
          <span className="inbox-stat-label">Unread</span><span className="inbox-stat-value">{counts?.unread ?? "–"}</span>
        </button>
        <div className="inbox-stat">
          <span className="inbox-stat-label">This week</span><span className="inbox-stat-value">{counts?.week ?? "–"}</span>
        </div>
      </div>

      <div className="inbox-tabs" role="tablist" aria-label="Which notifications">
        {NOTIFICATION_VIEWS.map((id) => (
          <button key={id} type="button" role="tab" aria-selected={view === id}
            className={`inbox-tab${view === id ? " active" : ""}`} onClick={() => pick(id)}>
            {NOTIFICATION_VIEW_LABELS[id]}
            {tabCount[id] ? <span className={`count-badge${id === "action" ? " alert" : ""}`}>{badgeCount(tabCount[id]!)}</span> : null}
          </button>
        ))}
      </div>

      <div className="audit-filters" role="search">
        <label className="audit-search">
          <Icon name="search" size={14} />
          <input className="form-input" placeholder="Search titles, requests, people…" value={draft.q ?? ""}
            aria-label="Search notifications" onChange={(e) => set({ q: e.target.value })} />
        </label>
        <select className="form-input" aria-label="Kind" value={draft.category ?? ""}
          onChange={(e) => set({ category: (e.target.value || undefined) as Filters["category"] })}>
          <option value="">Every kind</option>
          {NOTIFICATION_CATEGORIES.map((c) => <option key={c} value={c}>{NOTIFICATION_CATEGORY_LABELS[c]}</option>)}
        </select>
        {/* Dates are rarely needed: folded into one control. */}
        <details className={`inbox-dates${dated ? " on" : ""}`}>
          <summary className="btn btn-secondary btn-sm"><Icon name="calendar" size={14} /> {dated ? `${draft.from || "…"} – ${draft.to || "…"}` : "Any date"}</summary>
          <div className="inbox-dates-panel">
            <label className="audit-date">From <input type="date" className="form-input" value={draft.from ?? ""} onChange={(e) => set({ from: e.target.value })} /></label>
            <label className="audit-date">To <input type="date" className="form-input" value={draft.to ?? ""} onChange={(e) => set({ to: e.target.value })} /></label>
          </div>
        </details>
        <button type="button" className={`btn btn-sm ${selecting ? "btn-primary" : "btn-secondary"}`} aria-pressed={selecting}
          onClick={() => { setSelecting(!selecting); restart(); }}>
          <Icon name="check" size={14} /> {selecting ? "Done selecting" : "Select"}
        </button>
        {Object.values(draft).some(Boolean) && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft({})}>Clear</button>
        )}
      </div>

      {failure && <div className="notif-bar warning" role="alert">{failure}</div>}

      <AsyncSection query={query} label="notifications">
        {() => rows.length === 0 && stillLoading ? (
          <div className="card data-table-empty list-refreshing" role="status">
            <span className="spin-box spin"><Icon name="refresh" size={14} /></span> Refreshing notifications…
          </div>
        ) : rows.length === 0 ? (
          <div className="card data-table-empty">{Object.values(filters).some(Boolean) ? "Nothing matches these filters." : EMPTY[view ?? "inbox"]}</div>
        ) : (
          <div className="inbox-list card">
            {selecting && (
              <div className="inbox-toolbar">
                <label className="inbox-select-all">
                  <input type="checkbox" checked={allSelected} aria-label="Select all shown"
                    onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((n) => n.id)) : new Set())} />
                  {selected.size ? `${selected.size} selected` : "Select all"}
                </label>
                {selected.size > 0 && <>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={mark.isPending} onClick={() => markAs({ ids: [...selected], read: true })}>Mark read</button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={mark.isPending} onClick={() => markAs({ ids: [...selected], read: false })}>Mark unread</button>
                </>}
              </div>
            )}
            {waiting.length > 0 && (
              <section aria-label="Waiting for you">
                <h2 className="inbox-day waiting">Waiting for you</h2>
                {waiting.map((n) => item(n))}
              </section>
            )}
            {byDay(rest).map(({ day, rows: today }) => (
              <section key={day} aria-label={day}>
                <h2 className="inbox-day">{day}</h2>
                {today.map((n) => item(n))}
              </section>
            ))}
          </div>
        )}
      </AsyncSection>
      {query.hasNextPage && (
        <div className="audit-more">
          <button type="button" className="btn btn-secondary btn-sm" disabled={query.isFetchingNextPage} onClick={() => void showOlder()}>
            {query.isFetchingNextPage ? "Loading…" : "Show older notifications"}
          </button>
        </div>
      )}
    </div>
  );
}

const EMPTY: Record<NotificationView, string> = {
  inbox: "No notifications here. When a request you work on moves, you'll hear about it here.",
  unread: "You're all caught up.",
  action: "Nothing is waiting for you. Everything you were asked to do is done.",
  handled: "Nothing handled yet in the last 90 days.",
  archived: `Nothing older than ${NOTIFICATION_ARCHIVE_DAYS} days.`,
};
