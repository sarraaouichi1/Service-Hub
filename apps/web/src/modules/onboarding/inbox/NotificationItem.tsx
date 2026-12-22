import { isOpenTask, notificationCta, type AppNotification } from "@service-hub/shared";
import { NOTIFICATION_STYLE } from "../../../data/display";
import { Icon } from "../../../design-system";
import { clickable } from "../../../components/clickable";
import { useAuth } from "../../auth/useAuth";
import { ago, clock } from "./time";

/**
 * One notification. A task still waiting for this person stands out — red
 * edge, "Action needed", and a button that opens the page where the step is
 * taken (never the step itself: nothing is confirmed by a click in a list).
 * Once someone has handled it, it greys out and says who.
 *
 * In the bell the whole row opens it. On the Notifications page the row also
 * holds a checkbox and a read/unread button, and controls can't sit inside
 * another button: there the title is the button, and a click elsewhere on the
 * row is only a convenience for the mouse.
 */
export function NotificationItem({ n, onOpen, compact = false, selected, onSelect, onToggleRead }: {
  n: AppNotification;
  onOpen: (n: AppNotification) => void;
  compact?: boolean;
  selected?: boolean;
  /** Present while the page is in Select mode. */
  onSelect?: (checked: boolean) => void;
  onToggleRead?: () => void;
}) {
  const { user } = useAuth();
  const open = isOpenTask(n);
  const handled = n.category === "action" && Boolean(n.handledAt);
  // A task's icon is red while it waits; otherwise the kind's own colour.
  const style = open ? NOTIFICATION_STYLE.reject : handled ? NOTIFICATION_STYLE.info : NOTIFICATION_STYLE[n.type] ?? NOTIFICATION_STYLE.info;
  const handledBy = n.handledBy && n.handledBy === user?.name ? "you" : n.handledBy;
  const className = ["notif-item", n.read ? "" : "unread", open ? "task" : "", handled ? "handled" : "", compact ? "" : "notif-row"].filter(Boolean).join(" ");

  const icon = (
    <div className="notif-icon" style={{ background: style.bg, color: style.color }}>
      <Icon name={handled ? "check" : style.icon} size={16} />
    </div>
  );
  const status = (
    <>
      {open && <span className="notif-pill task"><span aria-hidden="true">●</span> Action needed</span>}
      {handled && (
        <span className="notif-pill done">
          <Icon name="check" size={11} /> Handled{handledBy ? ` by ${handledBy}` : ""}{n.handledAt ? ` · ${ago(n.handledAt)}` : ""}
        </span>
      )}
      {n.category === "comment" && <span className="notif-pill">Comment</span>}
    </>
  );
  // In the bell the whole row is the button, so its call to action is only a
  // label: a button inside a button is lost to screen readers.
  const cta = open && n.link && (compact
    ? <span className="notif-cta" aria-hidden="true">{notificationCta(n.event)} <Icon name="arrowRight" size={12} /></span>
    : (
      <button type="button" className="notif-cta" onClick={(e) => { e.stopPropagation(); onOpen(n); }}>
        {notificationCta(n.event)} <Icon name="arrowRight" size={12} />
      </button>
    ));
  const dot = !n.read && <div className="notif-dot" aria-label="Unread" />;

  if (compact) {
    return (
      <div className={className} data-category={n.category} {...clickable(() => onOpen(n))}>
        {icon}
        <div className="notif-body">
          <div className="notif-title">{n.title}</div>
          <div className="notif-desc">{n.desc}</div>
          <div className="notif-time">{status}<span>{ago(n.createdAt)}</span></div>
          {cta}
        </div>
        {dot}
      </div>
    );
  }

  // The row's click is for the mouse only; the title button is the keyboard's way in.
  return (
    <div className={className} data-category={n.category}
      onClick={(e) => { if (!(e.target as HTMLElement).closest("input, button")) onOpen(n); }}>
      {onSelect && (
        <input type="checkbox" className="notif-select" checked={selected ?? false} aria-label={`Select “${n.title}”`}
          onChange={(e) => onSelect(e.target.checked)} />
      )}
      {icon}
      <div className="notif-body">
        <button type="button" className="notif-title notif-title-button" onClick={() => onOpen(n)}>{n.title}</button>
        <div className="notif-desc">{n.desc}</div>
        <div className="notif-time">{status}</div>
        {cta}
      </div>
      <div className="notif-side">
        {dot}
        <span className="notif-when">{clock(n.createdAt)}</span>
        {onToggleRead && (
          <button type="button" className="btn btn-ghost btn-sm notif-toggle" onClick={onToggleRead}>
            {n.read ? "Mark unread" : "Mark read"}
          </button>
        )}
      </div>
    </div>
  );
}
