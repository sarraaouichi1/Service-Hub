import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { isOpenTask, type AppNotification } from "@service-hub/shared";
import { badgeCount } from "../../../data/display";
import { useMarkNotifications, useNotifications } from "../../../queries";
import { BELL } from "../../../queryClient";
import { Icon, useDismiss } from "../../../design-system";
import { NotificationItem } from "./NotificationItem";
import "../../../styles/onboarding.css";

/**
 * The bell, in every module's header (the hub's start page and Patch too), so
 * what waits for someone never vanishes when they leave Onboarding.
 */
type BellTab = "action" | "inbox" | "unread";

export function NotificationsMenu() {
  const bell = useNotifications(BELL);
  const { data } = bell;
  const mark = useMarkNotifications();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<BellTab>("action");
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);
  const needsYouEnabled = (data?.counts.action ?? 0) > 0 || (open && tab === "action");
  // "Needs you" is fetched in the background whenever something waits, so the
  // bell opens on a list that is already there; fetched only on opening, it
  // showed "Nothing is waiting for you" for a moment under a red count.
  // "All" is the bell's shared query; "Unread" loads when picked.
  const needsYou = useNotifications({ ...BELL, view: "action" }, { enabled: needsYouEnabled });
  const unreadList = useNotifications({ ...BELL, view: "unread" }, { enabled: open && tab === "unread" });
  // Every list answer carries the counts; the newest one wins, so a list that
  // has just come back empty isn't contradicted by an older count above it.
  const counts = [bell, needsYou, unreadList]
    .filter((q) => q.data)
    .sort((a, b) => b.dataUpdatedAt - a.dataUpdatedAt)[0]?.data?.counts;
  const waiting = counts?.action ?? 0;
  const unread = counts?.unread ?? 0;
  // Needs you + Unread, the two numbers the tabs show, added up.
  const total = counts?.bell ?? unread + waiting;
  // The count and the list refresh on their own timers; a changed count
  // reloads the list, so the two never disagree for long.
  const refetchNeedsYou = needsYou.refetch;
  useEffect(() => { if (waiting > 0) void refetchNeedsYou(); }, [waiting, refetchNeedsYou]);
  const current = tab === "inbox" ? bell : tab === "action" ? needsYou : unreadList;
  const notifs = current.data?.notifications ?? [];
  // An empty list is only stated once it is known to be empty: while a list is
  // loading or refreshing — or still disagrees with the count above it — the
  // bell says it is refreshing, never "Nothing is waiting for you".
  const listCount = tab === "action" ? waiting : tab === "unread" ? unread : undefined;
  // A failed load says so (with a retry) rather than spinning for ever.
  const failed = current.isError && !current.isFetching && notifs.length === 0;
  const refreshing = !failed && ((!current.data && current.isPending) || (current.isFetching && notifs.length === 0)
    || (listCount !== undefined && listCount > 0 && notifs.length === 0));
  const refreshAll = () => { void bell.refetch(); void needsYou.refetch(); if (tab === "unread") void unreadList.refetch(); };
  const busy = bell.isFetching || needsYou.isFetching || unreadList.isFetching;
  // All: what waits for this person first, then the rest by time.
  const shown = tab === "inbox" ? [...notifs.filter(isOpenTask), ...notifs.filter((n) => !isOpenTask(n))] : notifs;

  const toggle = () => setOpen((o) => {
    // Opens on what waits for this person, when something does.
    if (!o) setTab(waiting > 0 ? "action" : "inbox");
    return !o;
  });
  const openOne = (n: AppNotification) => {
    if (!n.read) mark.mutate({ ids: [n.id], read: true });
    // Workflow notifications open the page where the next step is taken.
    if (n.link) { close(); void navigate({ to: n.link }); }
  };
  const tabs: { id: BellTab; label: string; count?: number }[] = [
    { id: "action", label: "Needs you", count: waiting },
    { id: "inbox", label: "All", count: counts?.all },
    { id: "unread", label: "Unread", count: unread },
  ];

  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button
        type="button"
        className="icon-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={total ? `Notifications, ${total} new${waiting ? `, ${waiting} waiting for you` : ""}` : "Notifications"}
        onClick={toggle}
      >
        <Icon name="bell" size={18} />
        {/* Every notification wanting attention is counted; red when one of them waits for this person. */}
        {total > 0 && <span className={`icon-button-badge ${waiting > 0 ? "alert" : "info"}`} data-count={total}>{badgeCount(total)}</span>}
      </button>
      {open && (
        <div className="menu menu-wide notif-menu fade-in" role="menu">
          <div className="menu-header">
            <div className="menu-title">Notifications</div>
            <div className="menu-header-actions">
              <button type="button" className="icon-button icon-button-sm" onClick={refreshAll} disabled={busy}
                aria-label="Refresh notifications" title="Refresh">
                <span className={`spin-box${busy ? " spin" : ""}`}><Icon name="refresh" size={14} /></span>
              </button>
              <button type="button" className="link-arrow" onClick={() => mark.mutate({ all: true, read: true })} disabled={!unread}>Mark all read</button>
            </div>
          </div>
          <div className="notif-tabs" role="tablist" aria-label="Which notifications">
            {tabs.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id}
                className={`inbox-tab${tab === t.id ? " active" : ""}`} onClick={() => setTab(t.id)}>
                {t.label}{t.count ? <span className={`count-badge${t.id === "action" ? " alert" : ""}`}>{badgeCount(t.count)}</span> : null}
              </button>
            ))}
          </div>
          <div className="notif-list">
            {failed ? (
              <div className="data-table-empty async-error" role="alert">
                Couldn't load notifications. {current.error?.message}{" "}
                <button type="button" className="link-arrow" onClick={() => void current.refetch()}>Try again</button>
              </div>
            ) : refreshing && shown.length === 0 ? (
              <div className="data-table-empty list-refreshing" role="status">
                <span className="spin-box spin"><Icon name="refresh" size={14} /></span> Refreshing notifications…
              </div>
            ) : shown.length === 0 && (
                <div className="data-table-empty">{tab === "action" ? "Nothing is waiting for you." : tab === "unread" ? "You're all caught up." : "No notifications yet."}</div>
              )}
            {shown.map((n) => <NotificationItem key={n.id} n={n} compact onOpen={openOne} />)}
          </div>
          <Link to="/onboarding/notifications" className="menu-footer-link" onClick={close}>
            See all notifications <Icon name="arrowRight" size={14} />
          </Link>
        </div>
      )}
    </div>
  );
}
