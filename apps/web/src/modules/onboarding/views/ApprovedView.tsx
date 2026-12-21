import { useState } from "react";
import { useOpenProject } from "../requests/useOpenProject";
import { ConfigurationLink } from "../components/ConfigurationLink";
import { STATUS_MAP } from "../../../data/display";
import { Icon } from "../../../components/Icon";
import { useProjects, useUpdateProject } from "../../../queries";
import { ProjectMeta } from "../components/ProjectMeta";
import { useAuth } from "../../auth/useAuth";
import type { Project } from "../../../types";
import { needsHandover } from "@service-hub/shared";

// New onboardings and change requests are separate queues: one creates an
// installation, the other edits a live one, and DevOps handles them differently.
const SECTIONS: { key: string; label: string; empty: string; match: (p: Project) => boolean }[] = [
  { key: "new", label: "New onboardings to set up", empty: "No new onboardings waiting.", match: (p) => p.status === "approved" && p.kind !== "change" },
  { key: "changes", label: "Change requests to apply", empty: "No change requests waiting.", match: (p) => p.status === "approved" && p.kind === "change" },
  { key: "live", label: "Done", empty: "Nothing set up yet.", match: (p) => p.status === "onboarded" },
];

export function ApprovedView() {
  const allProjects = useProjects();
  const { user, can } = useAuth();
  const [failure, setFailure] = useState<string | null>(null);

  const canDeploy = can("project:deploy");

  const advance = useUpdateProject({
    onSuccess: () => setFailure(null),
    onError: (error) => setFailure(error.message),
  });

  const openProject = useOpenProject();

  if (!canDeploy && !user?.roles?.includes("Admin")) {
    return (
      <div className="fade-in">
        <div className="page-header">
          <div className="page-title">Ready for deployment</div>
          <div className="page-desc">Dedicated to DevOps Team members.</div>
        </div>
        <div className="callout callout-warning">
          <Icon name="shield" size={18} />
          <div>
            <strong>Access Restricted</strong>
            <p style={{ margin: "4px 0 0 0", fontSize: 13 }}>
              This section is dedicated exclusively to the <strong>DevOps Team</strong> for deploying approved customer installations. Requesters and the ISA team do not have deployment clearance.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fade-in">
      <div className="page-header">
        <div className="page-title">Ready for deployment</div>
        <div className="page-desc">
          What the ISA team released and what requesters asked to change. Set it up from the configuration, then mark it done — the requester is told.
        </div>
      </div>

      {failure && <div className="error-msg" role="alert" style={{ marginBottom: 16 }}>⚠ {failure}</div>}

      {SECTIONS.map(section => {
        const projects = (allProjects.data ?? []).filter(section.match);
        return (
          <div key={section.key} style={{ marginBottom: 28 }}>
            <div className="deploy-section-label" style={{ fontSize: 11, fontWeight: 700, color: "var(--gray-400)", textTransform: "uppercase", letterSpacing: "1px", marginBottom: 10 }}>
              {section.label} ({projects.length})
            </div>
            {projects.length === 0 ? (
              <div style={{ background: "var(--color-surface)", border: "1px dashed var(--gray-200)", borderRadius: 10, padding: "24px", fontSize: 13, color: "var(--gray-400)", textAlign: "center" }}>
                {section.empty}
              </div>
            ) : projects.map(p => {
              const waiting = p.status === "approved";
              const change = p.kind === "change";
              return (
                <div key={p.id} className="project-card" style={{ marginBottom: 12, cursor: "default", borderLeft: `4px solid ${waiting ? "var(--green)" : "var(--blue)"}` }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                      <div className="project-name">{p.name}</div>
                      {change
                        ? <span className={`badge ${waiting ? "badge-changes" : "badge-onboarded"}`}>{waiting ? "Change request" : "Change applied"}</span>
                        : <span className={`badge ${STATUS_MAP[p.status].cls}`}>{STATUS_MAP[p.status].label}</span>}
                    </div>
                    <ProjectMeta project={p} />
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <ConfigurationLink projectId={p.id} className="btn btn-secondary" />
                    <button className="btn btn-secondary" style={{ fontSize: 12 }} onClick={() => openProject(p)}>
                      <Icon name="eye" size={13} /> {waiting ? "Open request" : "Open installation"}
                    </button>
                    {/* An e-receipt onboarding goes live with its credentials, entered on the request. */}
                    {waiting && needsHandover(p) && (
                      <button className="btn btn-primary" style={{ fontSize: 12 }} onClick={() => openProject(p)}>
                        <Icon name="lock" size={13} /> Hand over credentials…
                      </button>
                    )}
                    {waiting && !needsHandover(p) && (
                      <button
                        className="btn btn-primary"
                        style={{ fontSize: 12, background: "var(--green)", borderColor: "var(--green)" }}
                        disabled={advance.isPending}
                        onClick={() => advance.mutate({ id: p.id, patch: { status: "onboarded", version: p.version } })}>
                        <Icon name="check" size={13} /> {advance.isPending ? "Saving…" : change ? "Apply change" : "Complete Deployment"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
