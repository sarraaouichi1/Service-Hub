import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  NOTIFICATION_ARCHIVE_DAYS, NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORY_LABELS,
  type AppNotification, type NotificationView,
} from "@service-hub/shared";
import { AsyncSection } from "../../../components/AsyncSection";
import { Icon, PageHeader } from "../../../design-system";
import { listNotifications, type NotificationFilters } from "../../../api";
import { useMarkNotifications, useNotifications } from "../../../queries";
import { NotificationItem } from "./NotificationItem";
import { byDay, dayRange } from "./time";

const PAGE = 50;

type Filters = Omit<NotificationFilters, "view" | "before" | "limit">;

/**
 * Everything the hub has told this person: action needed, status updates and
 * comments, filtered and marked read or unread one by one or together.
 * Notifications older than 90 days move to Archived.
 */
export function NotificationsView() {
  const navigate = useNavigate();
  const [view, setView] = useState<NotificationView>("inbox");
  const [draft, setDraft] = useState<Filters>({});
  const [filters, setFilters] = useState<Filters>({});
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [older, setOlder] = useState<AppNotification[]>([]);
  const [olderMore, setOlderMore] = useState<boolean | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const sent = { ...dayRange(filters), view };
  const query = useNotifications({ ...sent, limit: PAGE });
  const mark = useMarkNotifications();

  // Every change of filter or view starts the list afresh.
  const restart = () => { setOlder([]); setOlderMore(null); setSelected(new Set()); };
  // Search waits for a pause in typing.
  useEffect(() => {
    const timer = window.setTimeout(() => { setFilters(draft); restart(); }, 300);
    return () => window.clearTimeout(timer);
  }, [draft]);

  // Older pages are fetched once; their read state follows what was done here.
  const fresh = query.data?.notifications;
  const rows = useMemo(() => [...(fresh ?? []), ...older], [fresh, older]);
  const more = olderMore ?? query.data?.more ?? false;
  const counts = query.data?.counts;
  const set = (patch: Filters) => setDraft((d) => ({ ...d, ...patch }));

  const markAs = (body: { ids?: number[]; all?: boolean; read: boolean }) => {
    setFailure(null);
    mark.mutate(body, {
      onSuccess: () => {
        const ids = body.all ? null : new Set(body.ids);
        setOlder((o) => o.map((n) => (!ids || ids.has(n.id) ? { ...n, read: body.read } : n)));
        setSelected(new Set());
      },
      onError: (e) => setFailure(`Couldn't update them: ${e.message}. Try again.`),
    });
  };

  const openOne = (n: AppNotification) => {
    if (!n.read) markAs({ ids: [n.id], read: true });
    if (n.link) void navigate({ to: n.link });
  };

  const showOlder = async () => {
    const last = rows.at(-1);
    if (!last) return;
    setLoadingOlder(true);
    try {
      const page = await listNotifications({ ...sent, limit: PAGE, before: last.id });
      setOlder((o) => [...o, ...page.notifications]);
      setOlderMore(page.more);
    } catch (e) {
      setFailure(`Couldn't load older notifications: ${(e as Error).message}. Try again.`);
    } finally {
      setLoadingOlder(false);
    }
  };

  const tabs: { id: NotificationView; label: string; count?: number }[] = [
    { id: "inbox", label: "Inbox" },
    { id: "unread", label: "Unread", count: counts?.unread },
    { id: "action", label: "Action needed", count: counts?.action },
    { id: "archived", label: "Archived" },
  ];
  const allSelected = rows.length > 0 && rows.every((n) => selected.has(n.id));
  const toggle = (id: number, on: boolean) => setSelected((s) => {
    const next = new Set(s);
    if (on) next.add(id); else next.delete(id);
    return next;
  });

  return (
    <div className="fade-in inbox">
      <PageHeader title="Notifications"
        description={`What the hub has told you about your requests and your work. After ${NOTIFICATION_ARCHIVE_DAYS} days a notification moves to Archived.`}
        actions={
          <button type="button" className="btn btn-secondary btn-sm" disabled={!counts?.unread || mark.isPending}
            onClick={() => markAs({ all: true, read: true })}>
            <Icon name="check" size={14} /> Mark all read
          </button>
        } />

      <div className="inbox-tabs" role="tablist" aria-label="Which notifications">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={view === t.id}
            className={`inbox-tab${view === t.id ? " active" : ""}`} onClick={() => { setView(t.id); restart(); }}>
            {t.label}{t.count ? <span className="count-badge">{t.count}</span> : null}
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
        <label className="audit-date">From <input type="date" className="form-input" value={draft.from ?? ""} onChange={(e) => set({ from: e.target.value })} /></label>
        <label className="audit-date">To <input type="date" className="form-input" value={draft.to ?? ""} onChange={(e) => set({ to: e.target.value })} /></label>
        {Object.values(draft).some(Boolean) && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft({})}>Clear</button>
        )}
      </div>

      {failure && <div className="notif-bar warning" role="alert">{failure}</div>}

      <AsyncSection query={query} label="notifications">
        {() => rows.length === 0 ? (
          <div className="card data-table-empty">{Object.values(filters).some(Boolean) ? "Nothing matches these filters." : EMPTY[view]}</div>
        ) : (
          <div className="inbox-list card">
            <div className="inbox-toolbar">
              <label className="inbox-select-all">
                <input type="checkbox" checked={allSelected} aria-label="Select all shown"
                  onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((n) => n.id)) : new Set())} />
                {selected.size ? `${selected.size} selected` : "Select"}
              </label>
              {selected.size > 0 && <>
                <button type="button" className="btn btn-ghost btn-sm" disabled={mark.isPending} onClick={() => markAs({ ids: [...selected], read: true })}>Mark read</button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={mark.isPending} onClick={() => markAs({ ids: [...selected], read: false })}>Mark unread</button>
              </>}
            </div>
            {byDay(rows).map(({ day, rows: today }) => (
              <section key={day} aria-label={day}>
                <h2 className="inbox-day">{day}</h2>
                {today.map((n) => (
                  <NotificationItem key={n.id} n={n} onOpen={openOne}
                    selected={selected.has(n.id)} onSelect={(on) => toggle(n.id, on)}
                    onToggleRead={() => markAs({ ids: [n.id], read: !n.read })} />
                ))}
              </section>
            ))}
          </div>
        )}
      </AsyncSection>
      {more && (
        <div className="audit-more">
          <button type="button" className="btn btn-secondary btn-sm" disabled={loadingOlder} onClick={() => void showOlder()}>
            {loadingOlder ? "Loading…" : "Show older notifications"}
          </button>
        </div>
      )}
    </div>
  );
}

const EMPTY: Record<NotificationView, string> = {
  inbox: "No notifications here. When a request you work on moves, you'll hear about it here.",
  unread: "You're all caught up.",
  action: "Nothing is waiting for you.",
  archived: `Nothing older than ${NOTIFICATION_ARCHIVE_DAYS} days.`,
};
