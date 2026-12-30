import { useMemo, useState } from "react";
import { Link, getRouteApi, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { REQUEST_SECTIONS, availableActions, mergeChanges, needsHandover, type AuditChange, type Project, type ProjectEvent, type ProjectStatus } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { AsyncSection } from "../../../components/AsyncSection";
import { STATUS_MAP } from "../../../data/display";
import { keys, useProductLookup, useProject, useProjectConfiguration, useProjectEvents, usePsps, useUpdateProject } from "../../../queries";
import { useAuth } from "../../auth/useAuth";
import { ApiError } from "../../../api";
import { ConfirmDelivery } from "./ConfirmDelivery";
import { ActionDialog, type DialogAction } from "./ActionDialog";
import { Activity } from "./Activity";
import { AttachmentsPanel } from "../components/AttachmentsPanel";
import { formatWhen } from "./formatWhen";
import { ConfigurationView, type GroupMark } from "../configuration/ConfigurationView";
import { ChangeList } from "../components/ChangeList";
import { HandoverCard, HandoverForm } from "./Handover";

const route = getRouteApi("/onboarding/projects/$id");

/**
 * One request on one page: where it stands, what happens next and who does
 * it, and two tabs — an overview with its history and comments, and its full
 * configuration with a Copy button on every field. Every lifecycle step —
 * confirming, deploying, sending back, rejecting, withdrawing — starts here;
 * the buttons drawn come from the same `availableActions` the server enforces.
 */
export function ProjectDetailView() {
  const id = Number(route.useParams().id);
  const project = useProject(id);
  return (
    <div className="fade-in request-page">
      <Link to="/onboarding/projects" search={{ status: "all", q: undefined }} className="btn btn-ghost btn-sm request-back">
        <Icon name="chevronLeft" size={14} /> All projects
      </Link>
      <AsyncSection query={project} label="the request">
        {(p) => <RequestDetail project={p} />}
      </AsyncSection>
    </div>
  );
}

type Tab = "overview" | "configuration";

function RequestDetail({ project: p }: { project: Project }) {
  const { user, can } = useAuth();
  const navigate = useNavigate();
  // DevOps works from the configuration, so it opens there for them; a link
  // can name either tab.
  const tab: Tab = route.useSearch().tab ?? (can("project:deploy") ? "configuration" : "overview");
  const setTab = (next: Tab) =>
    void navigate({ to: "/onboarding/projects/$id", params: { id: String(p.id) }, search: { tab: next }, replace: true });
  const events = useProjectEvents(p.id);
  // A colleague on the submitter's side (same country or company) may do what the submitter may.
  const actions = availableActions({ ...p, mine: p.yours ?? p.mine }, user?.permissions);
  const [dialog, setDialog] = useState<DialogAction | null>(null);
  const status = STATUS_MAP[p.status];
  const lastSendBack = useMemo(() => [...(events.data ?? [])].reverse().find((e) => e.kind === "sent-back"), [events.data]);
  const closing = useMemo(() => [...(events.data ?? [])].reverse().find((e) => e.kind === p.status), [events.data, p.status]);

  return (
    <>
      <header className="request-head">
        <div className="request-title-row">
          <h1 className="page-title">{p.name}</h1>
          <span className={`badge ${status?.cls ?? ""}`}>{status?.label ?? p.status}</span>
          {p.kind === "change" && <span className="badge badge-outline">Change request</span>}
        </div>
        <div className="page-desc">
          Request #{p.id} · {p.partner}{p.country ? ` · ${p.country}` : ""} · submitted by {p.pm}
          {p.createdAt ? `, ${formatWhen(p.createdAt)}` : ""}
        </div>
        {actions.includes("withdraw") && (
          <button type="button" className="btn btn-ghost btn-sm request-withdraw" onClick={() => setDialog("withdraw")}>
            Withdraw request
          </button>
        )}
      </header>

      {/* Right under the title, so the configuration is one click from anywhere
          on the page, for every role — not below the steps and the next action. */}
      <div className="request-tabs" role="tablist" aria-label="Request">
        {(["overview", "configuration"] as const).map((t) => (
          <button key={t} type="button" role="tab" id={`tab-${t}`} aria-selected={tab === t} aria-controls={`panel-${t}`}
            className={`request-tab${tab === t ? " active" : ""}`} onClick={() => setTab(t)}>
            <Icon name={t === "overview" ? "fileText" : "copy"} size={15} />
            <span className="request-tab-text">
              <span>{t === "overview" ? "Overview & activity" : "Configuration"}</span>
              <span className="request-tab-sub">{t === "overview" ? "Status, next step, files, comments" : "Every field, with Copy buttons"}</span>
            </span>
            {t === "overview" && (events.data?.filter((e) => e.kind === "comment").length ?? 0) > 0 && (
              <span className="request-tab-count">{events.data!.filter((e) => e.kind === "comment").length}</span>
            )}
          </button>
        ))}
      </div>

      <RequestStepper project={p} closedFrom={closing?.fromStatus ?? undefined} />

      {p.status === "changes-requested" && lastSendBack && (
        <SentBackBanner project={p} event={lastSendBack} canResubmit={actions.includes("resubmit")} />
      )}
      {(p.status === "rejected" || p.status === "withdrawn") && closing && (
        <div className={`request-banner ${p.status}`} role="status">
          <Icon name={p.status === "rejected" ? "alert" : "info"} size={18} />
          <div>
            <strong>{p.status === "rejected" ? `Rejected by ${closing.actorName}` : `Withdrawn by ${closing.actorName}`}</strong>
            <span className="text-muted"> · {formatWhen(closing.createdAt)}</span>
            {closing.message && <p className="request-quote">“{closing.message}”</p>}
          </div>
        </div>
      )}

      <NextStep project={p} actions={actions} onAction={setDialog} canDeploy={can("project:deploy")} canConfirm={can("payment:confirm")} />


      {tab === "overview" ? (
        <div className="request-grid" role="tabpanel" id="panel-overview" aria-labelledby="tab-overview">
          <div>
            {/* The credentials DevOps handed over: to the requester, DevOps and administrators only (the API says the same). */}
            {p.hasHandover && (p.yours || can("project:deploy") || can("project:override")) && (
              <HandoverCard project={p} canEdit={can("project:deploy")} />
            )}
            <Summary project={p} onShowConfiguration={() => setTab("configuration")} />
            <AttachmentsPanel owner={{ projectId: p.id }} />
          </div>
          <aside className="request-side" aria-label="Activity">
            <AsyncSection query={events} label="the history">
              {(list) => <Activity projectId={p.id} events={list} />}
            </AsyncSection>
          </aside>
        </div>
      ) : (
        <div role="tabpanel" id="panel-configuration" aria-labelledby="tab-configuration">
          <RequestConfiguration project={p} events={events.data} />
          {/* DevOps provisions from this tab and needs the logo and key file with it. */}
          <AttachmentsPanel owner={{ projectId: p.id }} />
        </div>
      )}

      {dialog && <ActionDialog project={p} action={dialog} onClose={() => setDialog(null)} />}
    </>
  );
}

/**
 * Where the request is on its way: the steps of the main path, with a detour
 * marked at the step it left from — sent back, rejected or withdrawn there.
 */
function RequestStepper({ project: p, closedFrom }: { project: Project; closedFrom?: string }) {
  const technical = p.kind === "change" && p.requiresSalesOrder === false && !p.salesOrderNumber;
  const steps: { id: ProjectStatus | "submitted"; label: string }[] = [
    { id: "submitted", label: "Submitted" },
    ...(technical ? [] : [{ id: "sales-approval" as const, label: "Delivery Check" }]),
    { id: "approved", label: "Ready for deployment" },
    { id: "onboarded", label: "Onboarded" },
  ];
  const at = p.status === "changes-requested" ? (p.sentBackFrom || "sales-approval")
    : p.status === "rejected" || p.status === "withdrawn" ? (closedFrom === "changes-requested" ? p.sentBackFrom || "sales-approval" : closedFrom || "sales-approval")
    : p.status;
  const index = Math.max(0, steps.findIndex((s) => s.id === at));
  const off = p.status === "changes-requested" || p.status === "rejected" || p.status === "withdrawn";
  return (
    <ol className="request-stepper" aria-label="Progress">
      {steps.map((s, i) => {
        const state = p.status === "onboarded" || i < index ? "done" : i === index ? (off ? `off ${p.status}` : "current") : "todo";
        return (
          <li key={s.id} className={state} aria-current={i === index ? "step" : undefined}>
            <span className="request-step-dot">{state === "done" ? <Icon name="check" size={11} /> : i + 1}</span>
            <span className="request-step-label">
              {s.label}
              {i === index && off && <em>{STATUS_MAP[p.status].label}</em>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function SentBackBanner({ project: p, event, canResubmit }: { project: Project; event: ProjectEvent; canResubmit: boolean }) {
  const labels = event.sections.map((id) => REQUEST_SECTIONS.find((s) => s.id === id)?.label ?? id);
  return (
    <section className="request-banner changes" aria-labelledby="sent-back-title">
      <Icon name="refresh" size={18} />
      <div className="request-banner-body">
        <h2 id="sent-back-title">{event.actorName} sent this back for changes</h2>
        <div className="text-muted small">{formatWhen(event.createdAt)}{labels.length ? ` · look at: ${labels.join(", ")}` : ""}</div>
        <p className="request-quote">“{event.message}”</p>
        {!canResubmit && <p className="small text-muted">It is with {p.pm} now. It comes back here once they resubmit it.</p>}
      </div>
      {canResubmit && (
        <Link to="/onboarding/projects/$id/resubmit" params={{ id: String(p.id) }} className="btn btn-primary">
          Fix and resubmit <Icon name="arrowRight" size={14} />
        </Link>
      )}
    </section>
  );
}

/** What happens next, and the controls for it if it is this person's to do. */
function NextStep({ project: p, actions, onAction, canDeploy, canConfirm }: {
  project: Project; actions: string[]; onAction: (a: DialogAction) => void; canDeploy: boolean; canConfirm: boolean;
}) {
  const client = useQueryClient();
  const [failure, setFailure] = useState<{ message: string; stale: boolean } | null>(null);
  const deploy = useUpdateProject({
    onSuccess: () => setFailure(null),
    onError: (e) => setFailure({ message: e.message, stale: e instanceof ApiError && e.status === 409 }),
  });
  const reload = () => { setFailure(null); void client.invalidateQueries({ queryKey: keys.projects }); };

  const mine = p.status === "sales-approval" ? canConfirm : p.status === "approved" ? canDeploy : false;
  const secondary = (
    <div className="next-step-secondary">
      {actions.includes("send-back") && (
        <button type="button" className="btn btn-secondary" onClick={() => onAction("send-back")}>
          <Icon name="arrowLeft" size={13} /> Send back for changes
        </button>
      )}
      {actions.includes("reject") && (
        <button type="button" className="btn btn-ghost btn-danger-text" onClick={() => onAction("reject")}>Reject…</button>
      )}
    </div>
  );

  let body: React.ReactNode;
  if (p.status === "sales-approval" && mine) {
    body = <><p>Check the purchase number against the order and that the contract is valid, enter the sales order number, then release the request to DevOps.</p>{/* Keyed by version: when someone else changes the request, the field starts from what they saved. */}
      <ConfirmDelivery key={p.version} project={p} />{secondary}</>;
  } else if (p.status === "approved" && mine && needsHandover(p)) {
    body = <HandoverForm project={p} secondary={secondary} />;
  } else if (p.status === "approved" && mine) {
    body = (
      <>
        <p>Provision the installation from the Configuration tab below — every field has its own Copy button — {p.kind === "change" ? "then apply the change: the installation is updated and the requester is told." : "then mark it live: the installation is created in the same step."}</p>
        <div className="next-step-actions">
          <button type="button" className="btn btn-primary btn-deploy" disabled={deploy.isPending}
            onClick={() => deploy.mutate({ id: p.id, patch: { status: "onboarded", version: p.version } })}>
            <Icon name="check" size={13} /> {deploy.isPending ? "Completing…" : p.kind === "change" ? "Apply change" : "Complete deployment"}
          </button>
          {secondary}
        </div>
      </>
    );
  } else if (p.status === "rejected" && actions.includes("reopen")) {
    body = <><p>Rejected requests can be taken up again if the reason no longer holds.</p>
      <button type="button" className="btn btn-secondary" onClick={() => onAction("reopen")}>Reopen request</button></>;
  } else if (p.status === "changes-requested" && actions.includes("resubmit")) {
    body = <p>Make the changes asked for, then resubmit. Everything else you entered is kept.</p>;
  } else if (p.status === "changes-requested" && actions.includes("reject")) {
    body = <><p>Waiting for {p.pm} to make the changes.</p>{secondary}</>;
  } else if (p.status === "onboarded" && p.hasHandover) {
    body = <p>Live. The e-receipt credentials DevOps handed over are below{p.yours ? ", for you to set up the project" : ""}.</p>;
  } else if (p.status === "onboarded") {
    body = p.installationId
      ? <p>Live. <Link to="/onboarding/installations/$id" params={{ id: String(p.installationId) }}>Open the installation</Link> to see what the customer has and to request changes.</p>
      : <p>Live on entervo smart.</p>;
  } else {
    body = <p>{WAITING[p.status] ?? "Nothing to do here right now."}</p>;
  }

  return (
    <section className="next-step" aria-labelledby="next-step-title">
      <h2 id="next-step-title" className="next-step-title">{mine || actions.length ? "Your next step" : "Next step"}</h2>
      {body}
      {failure && (
        <div className="error-msg" role="alert">
          ⚠ {failure.message} {failure.stale && <button type="button" className="btn btn-ghost btn-sm" onClick={reload}>Reload</button>}
        </div>
      )}
    </section>
  );
}

const WAITING: Partial<Record<ProjectStatus, string>> = {
  "sales-approval": "Waiting for the ISA team to check the purchase number and contract, and enter the sales order number.",
  approved: "Waiting for DevOps to deploy it.",
  review: "Waiting for review.",
  "changes-requested": "Back with the submitter for changes.",
  rejected: "Rejected. Only the ISA team can reopen it.",
  withdrawn: "Withdrawn. Nothing more happens to this request.",
};

/** Every field the request was submitted with, a Copy button on each. */
function RequestConfiguration({ project: p, events }: { project: Project; events?: ProjectEvent[] }) {
  const configuration = useProjectConfiguration(p.id);
  // A change request is read for what it changes: DevOps applies the
  // difference, and the full configuration alone left them to find it.
  const changes = useMemo(() => p.kind === "change"
    ? mergeChanges((events ?? []).filter((e) => e.kind === "submitted" || e.kind === "resubmitted").map((e) => e.changes ?? []))
        .filter((c) => !REQUEST_ONLY.has(c.field))
    : null, [p.kind, events]);
  const markGroup = useMemo(() => changes ? groupMarks(changes) : undefined, [changes]);
  return (
    <AsyncSection query={configuration} label="the configuration">
      {(result) => result.configuration ? (
        // The number lives on the project — Sales may have entered or
        // corrected it after submission — so it wins over the submitted copy.
        <ConfigurationView
          data={{ ...result.configuration, salesOrderNumber: p.salesOrderNumber || result.configuration.salesOrderNumber }}
          title={`${changes ? "Change" : "Onboarding"} — ${p.name} (request #${p.id})`}
          markGroup={markGroup}
          intro={changes && <ChangeSummary changes={changes} applied={p.status === "onboarded"} />} />
      ) : (
        <div className="empty-panel">
          This request was submitted before configurations were kept with requests, so there is no configuration to show.
        </div>
      )}
    </AsyncSection>
  );
}

/** The request's own paperwork, not what DevOps sets up: left to the history. */
const REQUEST_ONLY = new Set(["contractDate", "purchaseNumber", "salesOrderNumber", "salesApproved"]);

/** Car parks and cell computers the change adds or edits, by the configuration's block ids. */
function groupMarks(changes: AuditChange[]): (groupId: string) => GroupMark | undefined {
  const marks = new Map<string, GroupMark>();
  for (const c of changes) {
    const m = /^(facilities|cellComputers)\.([^.]+)(\.|$)/.exec(c.field);
    if (!m || c.to === "removed") continue;
    const id = `${m[1] === "facilities" ? "facility" : "cell"}:${m[2]}`;
    if (!m[3] && c.to === "added") marks.set(id, "added");
    else if (!marks.has(id)) marks.set(id, "changed");
  }
  return (groupId) => {
    const facility = /^facility-\d+-(.*)$/.exec(groupId);
    if (facility) return marks.get(`facility:${facility[1]}`);
    const cell = /^cell-(.*)$/.exec(groupId);
    return cell ? marks.get(`cell:${cell[1]}`) : undefined;
  };
}

/** What a change request does to the installation, above its configuration. */
function ChangeSummary({ changes, applied }: { changes: AuditChange[]; applied: boolean }) {
  const added = changes.filter((c) => c.to === "added");
  const removed = changes.filter((c) => c.to === "removed");
  const edited = changes.filter((c) => c.to !== "added" && c.to !== "removed");
  return (
    <section className="change-request-summary" aria-labelledby="change-summary-title">
      <h3 id="change-summary-title">What this change does</h3>
      <p className="small text-muted">
        {applied ? "Applied to the installation. " : ""}Compared with the installation as it was when the change was requested.
        New and changed car parks and cell computers are marked below.
      </p>
      {changes.length === 0 && <p className="small">No field differs from the installation.</p>}
      {added.length > 0 && <div className="change-group"><div className="change-group-title">Added</div><ChangeList changes={added} created expanded /></div>}
      {edited.length > 0 && <div className="change-group"><div className="change-group-title">Changed</div><ChangeList changes={edited} expanded /></div>}
      {removed.length > 0 && <div className="change-group"><div className="change-group-title">Removed</div><ChangeList changes={removed} expanded /></div>}
    </section>
  );
}

function Summary({ project: p, onShowConfiguration }: { project: Project; onShowConfiguration: () => void }) {
  const productById = useProductLookup();
  const psps = usePsps();
  const products = p.product.split(",").filter(Boolean).map((id) => productById[id]?.name ?? id);
  const psp = p.psp ? psps.data?.find((x) => x.id === p.psp || x.name.toLowerCase() === p.psp.toLowerCase())?.name ?? p.psp : "";
  return (
    <section className="request-summary" aria-labelledby="summary-title">
      <div className="request-summary-head">
        <h2 id="summary-title" className="admin-section-title"><Icon name="fileText" size={16} /> Request</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onShowConfiguration}>
          Full configuration <Icon name="arrowRight" size={13} />
        </button>
      </div>
      <dl className="channel-facts inst-facts">
        <dt>Products</dt><dd>{products.join(", ") || "—"}</dd>
        <dt>Payment provider</dt><dd>{psp || "—"}</dd>
        <dt>Partner</dt><dd>{p.partner}</dd>
        <dt>Country</dt><dd>{p.country || "—"}</dd>
        <dt>Purchase number</dt><dd className="mono">{p.purchaseNumber || "—"}</dd>
        <dt>Sales order</dt><dd className="mono">{p.salesOrderNumber || "—"}</dd>
        <dt>Contract valid until</dt><dd>{p.contractValidUntil || "—"}</dd>
        <dt>Account manager</dt><dd>{p.accountManager || "Not assigned"}</dd>
        {p.kind === "change" && (p.changeSummary ?? []).length > 0 && (
          <><dt>Changes</dt><dd><ul className="change-list compact">{p.changeSummary!.map((l) => <li key={l}>{l}</li>)}</ul></dd></>
        )}
      </dl>
    </section>
  );
}
