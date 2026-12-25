import type { CSSProperties } from "react";
import { processStage } from "@service-hub/shared";
import { useOpenProject } from "../requests/useOpenProject";
import { Link, useNavigate } from "@tanstack/react-router";
import { STATUS_COLOR, progressPct } from "../../../data/display";
import { AsyncSection } from "../../../components/AsyncSection";
import { useCancellationsWaiting, useDrafts, useProjects } from "../../../queries";
import { ProjectMeta } from "../components/ProjectMeta";
import { Can } from "../../auth/Can";
import { useAuth } from "../../auth/useAuth";
import { projectFocusFor, type FocusTarget, type StatusFilter } from "../../../data/roleFocus";
import { StatusBadge } from "../../../components/StatusBadge";
import { clickable } from "../../../components/clickable";
import { formatSavedAt } from "../context/formatSavedAt";
import { useOnboarding } from "../context/onboardingContext";
import { Button, Icon, PageHeader, SectionHeader, StatCard } from "../../../design-system";
import type { Project } from "../../../types";


const greeting = () => {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
};

export function DashboardView() {
  const navigate = useNavigate();
  const { currentUser, startNewOnboarding: requestNewOnboarding, openDraft } = useOnboarding();
  const drafts = useDrafts().data?.drafts ?? [];
  const projects = useProjects();
  const { can } = useAuth();
  const waiting = useCancellationsWaiting(can("project:deploy") || can("payment:confirm"));
  const waitingCount = (waiting.data?.switchOff ?? 0) + (waiting.data?.invoicing ?? 0);

  const openProject = useOpenProject();
  // The cards and the recent list show what this user works on (roleFocus.ts).
  const focus = projectFocusFor(can);

  // A queue page for those who act on it; everyone else gets the filtered list.
  const goTo = (target: FocusTarget, tone: StatusFilter) => {
    if (target.to === "/onboarding/review-queue" && can("payment:confirm")) return void navigate({ to: target.to });
    if (target.to === "/onboarding/approved" && can("project:deploy")) return void navigate({ to: target.to });
    const status = target.to === "/onboarding/projects" ? target.status : tone;
    void navigate({ to: "/onboarding/projects", search: { status, q: undefined } });
  };

  const startNewOnboarding = requestNewOnboarding;

  /**
   * The server already sends only what this person may see (shared/scope.ts:
   * their countries, their company, what they submitted). Here they are only
   * ordered: what needs this person first, then by country, then by name.
   */
  const filterAndSortProjects = (list: Project[]) => {
    const result = [...list];

    // What needs this person first (Sales' Delivery Check), then by country,
    // then alphabetically by project name.
    const first = focus.first;
    result.sort((a, b) => {
      if (first && first(a) !== first(b)) return first(a) ? -1 : 1;
      const cA = (a.country || "").toUpperCase();
      const cB = (b.country || "").toUpperCase();
      if (cA !== cB) return cA.localeCompare(cB);
      return a.name.localeCompare(b.name);
    });

    return result;
  };

  return (
    <div className="fade-in">
      <PageHeader
        title={`${greeting()}, ${currentUser.name.split(" ")[0]}`}
        description={focus.description}
      />
      {/* Cancellations waiting for this person: DevOps' switch-offs, the ISA team's invoicing. */}
      {waitingCount > 0 && (
        <div className="resume-banner" role="status" data-banner="cancellations">
          <div className="icon-tile sm"><Icon name="calendar" size={18} /></div>
          <div className="resume-banner-text">
            <div className="resume-banner-title">{waitingCount === 1 ? "A cancellation waits for you" : `${waitingCount} cancellations wait for you`}</div>
            <div>
              {[
                waiting.data?.switchOff ? `${waiting.data.switchOff} to switch off on the customer's system` : "",
                waiting.data?.invoicing ? `${waiting.data.invoicing} to stop invoicing` : "",
              ].filter(Boolean).join(" · ")}
            </div>
          </div>
          <Link to="/onboarding/cancellations" className="btn btn-primary btn-sm">Open cancellations</Link>
        </div>
      )}
      {/* Drafts are the submitter's; Sales and DevOps open no requests (an old one is still on file). */}
      {drafts.length > 0 && can("project:create") && (
        <div className="resume-banner" role="status">
          <div className="icon-tile sm"><Icon name="fileText" size={18} /></div>
          <div className="resume-banner-text">
            <div className="resume-banner-title">Continue where you left off</div>
            <div>
              {drafts.length === 1
                ? <>Your draft <strong>{drafts[0]!.title}</strong> was saved {formatSavedAt(drafts[0]!.updatedAt)}.</>
                : <>You have {drafts.length} drafts — the latest, <strong>{drafts[0]!.title}</strong>, was saved {formatSavedAt(drafts[0]!.updatedAt)}.</>}
            </div>
          </div>
          <div className="resume-banner-actions">
            {drafts.length > 1 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void navigate({ to: "/onboarding/drafts" })}>All drafts</button>
            )}
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void openDraft(drafts[0]!.id)}>
              Continue {drafts.length > 1 ? "the latest" : "draft"} <Icon name="arrowRight" size={14} />
            </button>
          </div>
        </div>
      )}
      <AsyncSection query={projects} label="projects">
        {(list) => {
          const focused = list.filter(focus.includes);
          const displayProjects = filterAndSortProjects(focused);
          // The submitter side's to-do: requests sent back to them or a colleague of their country.
          const toFix = list.filter((p) => (p.yours ?? p.mine) && p.status === "changes-requested");

          return (
            <>
              {toFix.length > 0 && (
                <div className="resume-banner to-fix" role="status">
                  <div className="icon-tile sm"><Icon name="refresh" size={18} /></div>
                  <div className="resume-banner-text">
                    <div className="resume-banner-title">
                      {toFix.length === 1 ? "A request of yours needs changes" : `${toFix.length} of your requests need changes`}
                    </div>
                    <div>{toFix.map((p) => p.name).join(", ")} — S&amp;B sent {toFix.length === 1 ? "it" : "them"} back with a note.</div>
                  </div>
                  <div className="resume-banner-actions">
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => toFix.length === 1
                      ? openProject(toFix[0]!)
                      : navigate({ to: "/onboarding/projects", search: { status: "changes-requested", q: undefined } })}>
                      {toFix.length === 1 ? "Open it" : "See them"} <Icon name="arrowRight" size={14} />
                    </button>
                  </div>
                </div>
              )}
              <div className="stat-grid">
                {focus.cards.map(c => (
                  <div key={c.key} {...clickable(() => goTo(c.target, c.tone))} style={{ cursor: "pointer", display: "contents" }}>
                    {/* No count-up: it showed 0, 1, 6… before the real figure, and a
                        dashboard must never show a number that isn't true. */}
                    <StatCard
                      label={c.label}
                      value={focused.filter(c.match).length}
                      note={c.note}
                      tone={c.tone === "all" ? "var(--sb-ink)" : STATUS_COLOR[c.tone]}
                    />
                  </div>
                ))}
              </div>

              <SectionHeader
                title="Recent projects"
                actions={
                  <Can permission="project:create">
                    <Button icon="plus" onClick={startNewOnboarding}>New onboarding</Button>
                  </Can>
                }
              />
              <div className="project-grid">
                {displayProjects.map(p => (
                  <div key={p.id} className="project-card" style={{ "--project-tone": STATUS_COLOR[p.status] } as CSSProperties} {...clickable(() => openProject(p))}>
                    <div>
                      <div className="row" style={{ gap: "var(--space-3)", marginBottom: "var(--space-1)" }}>
                        <div className="project-name">{p.name}</div>
                        <StatusBadge project={p} focus={focus} />
                        {p.country && (
                          <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 7px", borderRadius: 4, background: "var(--color-surface-muted)", color: "var(--color-text-muted)", marginLeft: "auto" }}>
                            📍 {p.country}
                          </span>
                        )}
                      </div>
                      <ProjectMeta project={p} />
                      <div className="project-progress">
                        <div className="progress-bar">
                          <div className="progress-fill" style={{ width: `${progressPct(p)}%`, background: STATUS_COLOR[p.status] }} />
                        </div>
                        <div className="progress-label">{processStage(p.status).text}</div>
                      </div>
                    </div>
                    <Icon name="chevronRight" color="var(--color-text-subtle)" />
                  </div>
                ))}
                {displayProjects.length === 0 && <div className="async-state">{can("project:create") ? "No projects yet for your region or car park. Start one with New onboarding." : "Nothing waiting for you right now."}</div>}
              </div>
            </>
          );
        }}
      </AsyncSection>
    </div>
  );
}
