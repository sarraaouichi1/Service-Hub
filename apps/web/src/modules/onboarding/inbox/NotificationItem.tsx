import { NOTIFICATION_CATEGORY_LABELS, type AppNotification } from "@service-hub/shared";
import { NOTIFICATION_STYLE } from "../../../data/display";
import { Icon } from "../../../design-system";
import { clickable } from "../../../components/clickable";
import { useAuth } from "../../auth/useAuth";
import { ago, clock } from "./time";

/**
 * One notification. The bell shows it compact; the Notifications page adds
 * its kind, whether it was handled, and controls to select it and mark it
 * read or unread.
 */
export function NotificationItem({ n, onOpen, compact = false, selected, onSelect, onToggleRead }: {
  n: AppNotification;
  onOpen: (n: AppNotification) => void;
  compact?: boolean;
  selected?: boolean;
  onSelect?: (checked: boolean) => void;
  onToggleRead?: () => void;
}) {
  const style = NOTIFICATION_STYLE[n.type] ?? NOTIFICATION_STYLE.info;
  const { user } = useAuth();
  const open = n.category === "action" && !n.handledAt;
  const handledBy = n.handledBy && n.handledBy === user?.name ? "you" : n.handledBy;
  return (
    <div className={`notif-item${n.read ? "" : " unread"}${compact ? "" : " notif-row"}`} data-category={n.category}
      {...clickable(() => onOpen(n))}>
      {onSelect && (
        // The row opens the notification; the box only selects it.
        <input type="checkbox" className="notif-select" checked={selected ?? false} aria-label={`Select “${n.title}”`}
          onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) => onSelect(e.target.checked)} />
      )}
      <div className="notif-icon" style={{ background: style.bg, color: style.color }}>
        <Icon name={style.icon} size={16} />
      </div>
      <div className="notif-body">
        <div className="notif-title">{n.title}</div>
        <div className="notif-desc">{n.desc}</div>
        <div className="notif-time">
          {compact ? ago(n.createdAt) : clock(n.createdAt)}
          {!compact && <span className={`notif-kind kind-${n.category}`}>{NOTIFICATION_CATEGORY_LABELS[n.category]}</span>}
          {open && <span className="notif-open">Waiting for you</span>}
          {n.category === "action" && n.handledAt && (
            <span className="notif-handled"><Icon name="check" size={12} /> Handled{handledBy ? ` by ${handledBy}` : ""}</span>
          )}
        </div>
      </div>
      {onToggleRead && (
        <button type="button" className="btn btn-ghost btn-sm notif-toggle"
          onClick={(e) => { e.stopPropagation(); onToggleRead(); }} onKeyDown={(e) => e.stopPropagation()}>
          {n.read ? "Mark unread" : "Mark read"}
        </button>
      )}
      {!n.read && <div className="notif-dot" aria-label="Unread" />}
    </div>
  );
}
