import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Outlet, getRouteApi, useMatches, useNavigate } from "@tanstack/react-router";
import { badgeCount, countByStatus } from "../../data/display";
import { useCancellationsWaiting, useDrafts, useMarkNotifications, useNotifications, useProjects } from "../../queries";
import { AccountMenu, AppHeader, Button, Icon, ThemeMenu, useDismiss, useSidebarCollapsed } from "../../design-system";
import { OnboardingProvider } from "./context/OnboardingProvider";
import { useOnboarding } from "./context/onboardingContext";
import { NotificationItem } from "./inbox/NotificationItem";
import { useAuth } from "../auth/useAuth";
import { projectFocusFor } from "../../data/roleFocus";
import { isOpenTask, type AppNotification, type Permission } from "@service-hub/shared";
import type { IconName, RouteStaticData } from "../../types";
import "../../styles/onboarding.css";

const route = getRouteApi("/onboarding");

interface NavLink {
  to: string;
  icon: IconName;
  label: string;
  badge?: number;
  /** Red: the count is of things waiting for this person. */
  alert?: boolean;
  badgeTitle?: string;
  /** Also highlight this entry while a descendant route is active. */
  fuzzy?: boolean;
  /** Hidden from anyone who lacks any of these. The API enforces the same rule. */
  permission?: Permission | Permission[];
}

export function OnboardingLayout() {
  const { session } = route.useRouteContext();
  return (
    <OnboardingProvider currentUser={session.user}>
      <OnboardingShell />
    </OnboardingProvider>
  );
}

function OnboardingShell() {
  const matches = useMatches();
  const { startNewOnboarding } = useOnboarding();
  const projects = useProjects().data ?? [];
  const drafts = useDrafts().data?.drafts ?? [];
  // The bell's query: the sidebar's badge and the bell share one request.
  // What waits for this person: the same red count as the bell.
  const waitingForYou = useNotifications(BELL).data?.counts.action ?? 0;
  const { can } = useAuth();
  const waiting = useCancellationsWaiting(can("installation:read"));
  const cancellationTasks = waiting.data ? waiting.data.switchOff + waiting.data.invoicing : 0;
  const [collapsed, setCollapsed] = useSidebarCollapsed();

  // The deepest matched route carries the page title, so the page bar stays in
  // sync with the URL without a parallel view enum. "Admin — Countries" splits
  // into a breadcrumb section and a title.
  const active = [...matches].reverse().find(m => (m.staticData as RouteStaticData)?.title);
  const fullTitle = (active?.staticData as RouteStaticData | undefined)?.title ?? "Onboarding";
  const [section, title] = fullTitle.includes(" — ") ? fullTitle.split(" — ") : [null, fullTitle];
  const onWizard = matches.some(m => m.routeId.toString().includes("/wizard"));

  const mainNav: NavLink[] = [
    { to: "/onboarding/dashboard", icon: "grid", label: "Dashboard" },
    { to: "/onboarding/drafts", icon: "fileText", label: "My drafts", badge: drafts.length, permission: "project:create" },
    { to: "/onboarding/projects", icon: "list", label: "All projects", badge: projects.filter(projectFocusFor(can).includes).length },
    { to: "/onboarding/installations", icon: "server", label: "Installations", fuzzy: true, permission: "installation:read" },
    // Whoever records cancellations or confirms their steps. Red counts what
    // waits for this person; otherwise a grey count of the open ones, so a
    // cancellation shows from the moment it is recorded, not 14 days before.
    ...(can("installation:cancel") || can("project:deploy") || can("payment:confirm")
      ? [{ to: "/onboarding/cancellations", icon: "calendar", label: "Cancellations", permission: "installation:read",
          badge: cancellationTasks || waiting.data?.open || undefined, alert: cancellationTasks > 0,
          badgeTitle: cancellationTasks ? `${cancellationTasks} waiting for you` : "Open cancellations" } satisfies NavLink]
      : []),
  ];
  // The person's own lists, apart from the shared project lists.
  const personalNav: NavLink[] = [
    { to: "/onboarding/activity", icon: "clock", label: "My activity" },
    { to: "/onboarding/notifications", icon: "bell", label: "Notifications", badge: waitingForYou || undefined, alert: true },
  ];
  const reviewNav: NavLink[] = [
    {
      to: "/onboarding/review-queue",
      icon: "eye",
      label: "Delivery Check",
      badge: countByStatus(projects, "sales-approval"),
      permission: "payment:confirm",
    },
    {
      to: "/onboarding/approved",
      icon: "check",
      label: "Ready for deployment",
      badge: countByStatus(projects, "approved"),
      permission: "project:deploy",
    },
  ];
  const adminNav: NavLink[] = [
    // Partners and customers read templates only so the wizard can prefill a
    // country's locale; the admin screen is for S&B staff.
    { to: "/onboarding/admin/templates", icon: "globe", label: "Countries", permission: ["template:read", "project:read-any"] },
    { to: "/onboarding/admin/rules", icon: "shield", label: "Validation rules", permission: "rule:read" },
    { to: "/onboarding/admin/users", icon: "users", label: "User management", permission: "user:read" },
    { to: "/onboarding/admin/notifications", icon: "bell", label: "Notifications", permission: "account-manager:read" },
    { to: "/onboarding/admin/settings", icon: "settings", label: "Settings", permission: "settings:read" },
    { to: "/onboarding/admin/audit", icon: "activity", label: "Audit log", permission: "audit:read" },
  ];

  // A section with nothing the user may reach shouldn't leave a heading behind.
  const allowed = (items: NavLink[]) => items.filter(item =>
    !item.permission || [item.permission].flat().every(p => can(p)));

  const renderNav = (items: NavLink[]) => items.map(item => (
    <Link key={item.to} to={item.to} className="nav-item"
      activeProps={{ className: "nav-item active" }}
      activeOptions={{ exact: !item.fuzzy }}
      title={collapsed ? item.label : undefined}
      aria-label={collapsed ? item.label : undefined}>
      <Icon name={item.icon} />
      <span className="nav-label">{item.label}</span>
      {item.badge !== undefined && <span className={`count-badge nav-badge${item.alert ? " alert" : ""}`} title={item.badgeTitle}>{item.alert ? badgeCount(item.badge) : item.badge}</span>}
    </Link>
  ));

  return (
    <div className="app-frame">
      <AppHeader actions={<><ThemeMenu /><NotificationsMenu /><AccountMenu /></>} />
      <div className="app">
        <aside className={`sidebar${collapsed ? " collapsed" : ""}`} aria-label="Onboarding navigation">
          <div className="sidebar-module">
            <div className="sidebar-module-text">
              <div className="eyebrow accent">Module</div>
              <div className="sidebar-module-name">Onboarding</div>
            </div>
            <button type="button" className="sidebar-toggle" onClick={() => setCollapsed(!collapsed)}
              aria-expanded={!collapsed} aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
              title={collapsed ? "Expand navigation" : "Collapse navigation"}>
              <Icon name={collapsed ? "chevronRight" : "chevronLeft"} size={16} />
            </button>
          </div>
          {can("project:create") && (
            <div className="sidebar-cta">
              {collapsed ? (
                <button type="button" className="btn btn-primary btn-icon sidebar-cta-icon" onClick={startNewOnboarding}
                  aria-label="New onboarding" title="New onboarding">
                  <Icon name="plus" />
                </button>
              ) : (
                <Button block icon="plus" onClick={startNewOnboarding} aria-current={onWizard ? "page" : undefined}>
                  New onboarding
                </Button>
              )}
            </div>
          )}
          <div className="sidebar-section">
            <div className="sidebar-section-label">Projects</div>
            {renderNav(allowed(mainNav))}
          </div>
          <div className="sidebar-section sidebar-section-divided" aria-label="Your activity and notifications">
            {renderNav(personalNav)}
          </div>
          {allowed(reviewNav).length > 0 && (
            <div className="sidebar-section">
              <div className="sidebar-section-label">Review</div>
              {renderNav(allowed(reviewNav))}
            </div>
          )}
          {allowed(adminNav).length > 0 && (
            <div className="sidebar-section">
              <div className="sidebar-section-label">Administration</div>
              {renderNav(allowed(adminNav))}
            </div>
          )}
          <div className="sidebar-section" style={{ marginTop: "auto" }}>
            <Link to="/" className="nav-item subtle" title={collapsed ? "Back to hub" : undefined}><Icon name="chevronLeft" /> <span className="nav-label">Back to hub</span></Link>
          </div>
        </aside>

        <main className="main">
          <div className="topbar">
            {onWizard && (
              <Link to="/onboarding/dashboard" className="btn btn-ghost btn-icon" aria-label="Back to dashboard">
                <Icon name="chevronLeft" />
              </Link>
            )}
            <div>
              <nav className="breadcrumb" aria-label="Breadcrumb">
                <Link to="/onboarding/dashboard">Onboarding</Link>
                {section && <><Icon name="chevronRight" /><span>{section}</span></>}
              </nav>
              <h1 className="topbar-title">{title}</h1>
            </div>
          </div>
          <div className="content">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

/** The bell shows the newest few; the Notifications page has the rest. Its counts are the sidebar's too. */
const BELL = { limit: 10 } as const;
type BellTab = "action" | "inbox" | "unread";

function NotificationsMenu() {
  const { data } = useNotifications(BELL);
  const mark = useMarkNotifications();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<BellTab>("action");
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);
  const counts = data?.counts;
  const waiting = counts?.action ?? 0;
  const unread = counts?.unread ?? 0;
  // "Needs you" is fetched in the background whenever something waits, so the
  // bell opens on a list that is already there; fetched only on opening, it
  // showed "Nothing is waiting for you" for a moment under a red count.
  // "All" is the bell's shared query; "Unread" loads when picked.
  const needsYou = useNotifications({ ...BELL, view: "action" }, { enabled: waiting > 0 || (open && tab === "action") });
  const unreadList = useNotifications({ ...BELL, view: "unread" }, { enabled: open && tab === "unread" });
  // The count and the list refresh on their own timers; a changed count
  // reloads the list, so the two never disagree for long.
  const refetchNeedsYou = needsYou.refetch;
  useEffect(() => { if (waiting > 0) void refetchNeedsYou(); }, [waiting, refetchNeedsYou]);
  const current = tab === "inbox" ? { data, isPending: !data } : tab === "action" ? needsYou : unreadList;
  const notifs = current.data?.notifications ?? [];
  const loading = !current.data && current.isPending;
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
    { id: "inbox", label: "All" },
    { id: "unread", label: "Unread", count: unread },
  ];

  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button
        type="button"
        className="icon-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={waiting ? `Notifications, ${waiting} waiting for you` : unread ? `Notifications, ${unread} unread` : "Notifications"}
        onClick={toggle}
      >
        <Icon name="bell" size={18} />
        {/* Red: only what waits for this person. Something merely new is a quiet dot. */}
        {waiting > 0 ? <span className="icon-button-badge alert">{badgeCount(waiting)}</span>
          : unread > 0 && <span className="icon-button-dot" aria-hidden="true" />}
      </button>
      {open && (
        <div className="menu menu-wide notif-menu fade-in" role="menu">
          <div className="menu-header">
            <div className="menu-title">Notifications</div>
            <button type="button" className="link-arrow" onClick={() => mark.mutate({ all: true, read: true })} disabled={!unread}>Mark all read</button>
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
            {loading ? <div className="data-table-empty" role="status">Loading notifications…</div>
              : shown.length === 0 && (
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
