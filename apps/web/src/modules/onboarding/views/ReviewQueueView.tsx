import { useNavigate } from "@tanstack/react-router";
import { ConfigurationLink } from "../components/ConfigurationLink";
import { STATUS_MAP } from "../../../data/display";
import { Icon } from "../../../components/Icon";
import { Can } from "../../auth/Can";
import { AsyncSection } from "../../../components/AsyncSection";
import { useCatalogueNames, useProjects } from "../../../queries";
import { useAuth } from "../../auth/useAuth";
import { ConfirmDelivery } from "../requests/ConfirmDelivery";
import type { Project } from "@service-hub/shared";

export function ReviewQueueView() {
  const navigate = useNavigate();
  const projects = useProjects();
  const { user, can } = useAuth();

  const canConfirm = can("payment:confirm");
  const inStatus = (status: string) => (projects.data ?? []).filter(p => p.status === status);

  const awaitingProjects = [
    ...inStatus("sales-approval"),
    ...inStatus("review"),
  ];

  const openProject = (id: number) => navigate({ to: "/onboarding/projects/$id", params: { id: String(id) } });

  if (!canConfirm && !user?.roles?.includes("Admin")) {
    return (
      <div className="fade-in">
        <div className="page-header">
          <div className="page-title">Sales Delivery Confirmation</div>
          <div className="page-desc">Dedicated to Sales Team members.</div>
        </div>
        <div className="callout callout-warning">
          <Icon name="shield" size={18} />
          <div>
            <strong>Access Restricted</strong>
            <p style={{ margin: "4px 0 0 0", fontSize: 13 }}>
              This page is dedicated exclusively to the <strong>Sales Team</strong> to verify customer payment and contract validity. Requesters and other roles cannot confirm delivery.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fade-in">
      <div className="page-header">
        <div className="page-title">Sales Delivery Confirmation</div>
        <div className="page-desc">Review customer payment and contract validity before releasing requests for deployment.</div>
      </div>

      {/* Explanatory comment callout for Sales roles */}
      <div className="callout callout-info" style={{ marginBottom: 20 }}>
        <Icon name="info" size={18} />
        <div>
          <strong style={{ fontSize: 14 }}>Awaiting Sales Delivery Confirmation</strong>
          <p style={{ margin: "4px 0 0 0", fontSize: 13, color: "var(--gray-700)", lineHeight: 1.5 }}>
            This page is dedicated only for the <strong>Sales Team</strong>. Before granting delivery confirmation, please verify that the customer has confirmed payment and the contract is active and valid. Once confirmed, the request will immediately pass to the final step of onboarding (<strong>Ready for deployment</strong>) for the DevOps team.
          </p>
        </div>
      </div>

      {/* Awaiting Sales Delivery Confirmation List */}
      <div style={{ fontSize: 11, fontWeight: 700, color: "var(--gray-400)", textTransform: "uppercase", letterSpacing: "1px", marginBottom: 12 }}>
        Pending Sales Delivery Confirmations ({awaitingProjects.length})
      </div>

      {awaitingProjects.map(p => (
        <PendingDeliveryCard key={p.id} project={p} onOpen={() => openProject(p.id)} />
      ))}

      <AsyncSection query={projects} label="sales confirmation queue">
        {(list) => {
          const count = list.filter(p => p.status === "sales-approval" || p.status === "review").length;
          return count > 0 ? <></> : (
            <div className="async-state" style={{ background: "var(--color-surface)", borderRadius: 10, padding: 32, textAlign: "center", border: "1px dashed var(--gray-200)" }}>
              <Icon name="check" size={28} color="var(--green)" />
              <div style={{ fontSize: 14, fontWeight: 600, color: "var(--navy)", marginTop: 8 }}>All caught up!</div>
              <div style={{ fontSize: 13, color: "var(--gray-500)", marginTop: 4 }}>
                There are currently no onboarding requests awaiting sales delivery confirmation.
              </div>
            </div>
          );
        }}
      </AsyncSection>
    </div>
  );
}

/**
 * One request waiting for Sales: release it here (correcting the sales order
 * number or contract date first if needed), or open it to reject it.
 */
function PendingDeliveryCard({ project: p, onOpen }: { project: Project; onOpen: () => void }) {
  const names = useCatalogueNames();
  return (
    <div className="project-card delivery-card" style={{ marginBottom: 12, cursor: "default", borderLeft: "4px solid var(--status-sales)" }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
          <div className="project-name">{p.name}</div>
          <span className={`badge ${STATUS_MAP[p.status]?.cls || "badge-sales"}`}>
            {p.status === "sales-approval" ? "Awaiting Sales Confirmation" : STATUS_MAP[p.status]?.label}
          </span>
          {p.kind === "change" && <span className="badge badge-outline">Change request</span>}
          <span style={{ fontSize: 11, color: "var(--gray-500)", background: "var(--gray-100)", padding: "2px 8px", borderRadius: 4 }}>
            {names.products(p.product)}
          </span>
        </div>
        <div className="project-meta" style={{ display: "flex", gap: 16, fontSize: 12, color: "var(--gray-600)", flexWrap: "wrap" }}>
          <span><strong>Partner:</strong> {p.partner}</span>
          <span><strong>Country:</strong> {p.country || "—"}</span>
          <span><strong>PSP:</strong> {names.psp(p.psp) || "—"}</span>
          <span><strong>Requested by:</strong> {p.pm}</span>
        </div>
      </div>
      <div className="delivery-card-actions">
        <Can permission="payment:confirm" fallback={<span style={{ fontSize: 11, color: "var(--gray-400)" }}>Sales role required</span>}>
          <ConfirmDelivery key={p.version} project={p} />
        </Can>
        <ConfigurationLink projectId={p.id} className="btn btn-secondary" />
        <button className="btn btn-secondary" style={{ fontSize: 12 }} onClick={onOpen}>
          <Icon name="eye" size={13} /> View request
        </button>
      </div>
    </div>
  );
}
