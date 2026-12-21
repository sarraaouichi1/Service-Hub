import { NOTIFICATION_CATEGORY_LABELS, type AppNotification } from "@service-hub/shared";
import { NOTIFICATION_STYLE } from "../../../data/display";
import { Icon } from "../../../design-system";
import { clickable } from "../../../components/clickable";
import { useAuth } from "../../auth/useAuth";
import { ago, clock } from "./time";

/**
 * One notification. In the bell the whole row opens it. On the Notifications
 * page the row also holds a checkbox and a read/unread button, and controls
 * can't sit inside another button: there the title is the button, and a
 * click elsewhere on the row is only a convenience for the mouse.
 */
export function NotificationItem({ n, onOpen, compact = false, selected, onSelect, onToggleRead }: {
  n: AppNotification;
  onOpen: (n: AppNotification) => void;
  compact?: boolean;
  selected?: boolean;
  onSelect?: (checked: boolean) => void;
  onToggleRead?: () => void;
}) {
  const { user } = useAuth();
  const style = NOTIFICATION_STYLE[n.type] ?? NOTIFICATION_STYLE.info;
  const open = n.category === "action" && !n.handledAt;
  const handledBy = n.handledBy && n.handledBy === user?.name ? "you" : n.handledBy;
  const className = `notif-item${n.read ? "" : " unread"}${compact ? "" : " notif-row"}`;

  const icon = (
    <div className="notif-icon" style={{ background: style.bg, color: style.color }}>
      <Icon name={style.icon} size={16} />
    </div>
  );
  const dot = !n.read && <div className="notif-dot" aria-label="Unread" />;

  if (compact) {
    return (
      <div className={className} data-category={n.category} {...clickable(() => onOpen(n))}>
        {icon}
        <div className="notif-body">
          <div className="notif-title">{n.title}</div>
          <div className="notif-desc">{n.desc}</div>
          <div className="notif-time">{ago(n.createdAt)}</div>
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
        <div className="notif-time">
          {clock(n.createdAt)}
          <span className={`notif-kind kind-${n.category}`}>{NOTIFICATION_CATEGORY_LABELS[n.category]}</span>
          {open && <span className="notif-open">Waiting for you</span>}
          {n.category === "action" && n.handledAt && (
            <span className="notif-handled"><Icon name="check" size={12} /> Handled{handledBy ? ` by ${handledBy}` : ""}</span>
          )}
        </div>
      </div>
      {onToggleRead && (
        <button type="button" className="btn btn-ghost btn-sm notif-toggle" onClick={onToggleRead}>
          {n.read ? "Mark unread" : "Mark read"}
        </button>
      )}
      {dot}
    </div>
  );
}
