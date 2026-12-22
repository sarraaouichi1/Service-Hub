import { useCallback, useRef, useState } from "react";
import { Link, Outlet, getRouteApi, useMatches, useNavigate } from "@tanstack/react-router";
import { countByStatus } from "../../data/display";
import { useCancellationsWaiting, useDrafts, useMarkNotifications, useNotifications, useProjects } from "../../queries";
import { AccountMenu, AppHeader, Button, Icon, ThemeMenu, useDismiss, useSidebarCollapsed } from "../../design-system";
import { OnboardingProvider } from "./context/OnboardingProvider";
import { useOnboarding } from "./context/onboardingContext";
import { NotificationItem } from "./inbox/NotificationItem";
import { useAuth } from "../auth/useAuth";
import { projectFocusFor } from "../../data/roleFocus";
import type { AppNotification, Permission } from "@service-hub/shared";
import type { IconName, RouteStaticData } from "../../types";
import "../../styles/onboarding.css";

const route = getRouteApi("/onboarding");

interface NavLink {
  to: string;
  icon: IconName;
  label: string;
  badge?: number;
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
  const unread = useNotifications(BELL).data?.counts.unread ?? 0;
  const { can } = useAuth();
  const waiting = useCancellationsWaiting(can("project:deploy") || can("payment:confirm"));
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
    // Whoever records cancellations or confirms their steps; the badge counts what waits for this person.
    ...(can("installation:cancel") || can("project:deploy") || can("payment:confirm")
      ? [{ to: "/onboarding/cancellations", icon: "calendar", label: "Cancellations", badge: (waiting.data ? waiting.data.switchOff + waiting.data.invoicing : 0) || undefined, permission: "installation:read" } satisfies NavLink]
      : []),
  ];
  // The person's own lists, apart from the shared project lists.
  const personalNav: NavLink[] = [
    { to: "/onboarding/activity", icon: "clock", label: "My activity" },
    { to: "/onboarding/notifications", icon: "bell", label: "Notifications", badge: unread || undefined },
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
      {item.badge !== undefined && <span className="count-badge nav-badge">{item.badge}</span>}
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

/** The bell shows the newest few; the Notifications page has the rest. */
const BELL = { limit: 10 } as const;

function NotificationsMenu() {
  const { data } = useNotifications(BELL);
  const mark = useMarkNotifications();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);
  const notifs = data?.notifications ?? [];
  const unread = data?.counts.unread ?? 0;

  const openOne = (n: AppNotification) => {
    if (!n.read) mark.mutate({ ids: [n.id], read: true });
    // Workflow notifications open the page where the next step is taken.
    if (n.link) { close(); void navigate({ to: n.link }); }
  };

  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button
        type="button"
        className="icon-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        onClick={() => setOpen(o => !o)}
      >
        <Icon name="bell" size={18} />
        {unread > 0 && <span className="icon-button-badge">{unread}</span>}
      </button>
      {open && (
        <div className="menu menu-wide fade-in" role="menu">
          <div className="menu-header">
            <div className="menu-title">Notifications</div>
            <button type="button" className="link-arrow" onClick={() => mark.mutate({ all: true, read: true })} disabled={!unread}>Mark all read</button>
          </div>
          <div className="notif-list">
            {notifs.length === 0 && <div className="data-table-empty">You're all caught up.</div>}
            {notifs.map(n => <NotificationItem key={n.id} n={n} compact onOpen={openOne} />)}
          </div>
          <Link to="/onboarding/notifications" className="menu-footer-link" onClick={close}>
            See all notifications <Icon name="arrowRight" size={14} />
          </Link>
        </div>
      )}
    </div>
  );
}
