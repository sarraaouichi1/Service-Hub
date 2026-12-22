import { Fragment, useState, type FormEvent } from "react";
import { Link, getRouteApi } from "@tanstack/react-router";
import { OPEN_STATUSES, formatDay, lastActiveDay, type CancellationView } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { AsyncSection } from "../../../components/AsyncSection";
import { Field } from "../../../components/Field";
import { ApiError, type InstallationDetail } from "../../../api";
import { STATUS_MAP } from "../../../data/display";
import { useInstallation, useInstallationCancellations, useLinkCustomerUser, useUnlinkCustomerUser, usePsps } from "../../../queries";
import { CancellationCard } from "../cancellations/CancellationCard";
import { RecordCancellationDialog } from "../cancellations/RecordCancellationDialog";
import { useAuth } from "../../auth/useAuth";
import type { ProjectStatus } from "../../../types";

const route = getRouteApi("/onboarding/installations/$id");
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const OPEN: readonly string[] = OPEN_STATUSES;

/**
 * One installation as it is live now: what was bought, the car parks and cell
 * computers, the payment provider, and every request and change since it was
 * onboarded. An overview: changing it goes through one "Request a change"
 * button, not shortcuts per kind of change.
 */
export function InstallationDetailView() {
  const { id } = route.useParams();
  const query = useInstallation(Number(id));
  return (
    <div className="fade-in">
      <AsyncSection query={query} label="the installation">
        {(inst) => <Detail inst={inst} />}
      </AsyncSection>
    </div>
  );
}

function Detail({ inst }: { inst: InstallationDetail }) {
  const { can } = useAuth();
  const psps = usePsps();
  const openChange = inst.requests.find((r) => r.kind === "change" && OPEN.includes(r.status));
  const canChange = can("installation:change");
  const active = inst.products.filter((p) => p.status === "active");
  const cancellations = useInstallationCancellations(inst.id);
  const [recording, setRecording] = useState(false);
  const open = (cancellations.data?.cancellations ?? []).filter((c) => c.status === "scheduled" || c.status === "due");
  // The open cancellation a product is in, if any: its row says when it ends.
  const endingOf = (product: string): CancellationView | undefined => open.find((c) => c.products.some((p) => p.id === product));
  const pspName = inst.payment?.provider ? psps.data?.find((p) => p.id === inst.payment!.provider)?.name ?? inst.payment.provider : "";

  return (
    <>
      <div className="page-header installation-header">
        <div>
          <div className="page-title">{inst.name}</div>
          <div className="page-desc">
            {inst.customer.name}{inst.customer.operatorId ? ` · Operator ID ${inst.customer.operatorId}` : ""}
            {inst.customer.partner ? ` · ${inst.customer.partner}` : ""}{inst.country ? ` · ${inst.country}` : ""}
          </div>
        </div>
        <div className="installation-actions">
        {can("installation:cancel") && active.length > 0 && (
          <button type="button" className="btn btn-secondary" onClick={() => setRecording(true)}>
            <Icon name="calendar" size={14} /> Record cancellation
          </button>
        )}
        {canChange && (
          openChange ? (
            <span className="text-muted small" title="One change at a time">A change is in progress</span>
          ) : (
            <Link to="/onboarding/installations/$id/change" params={{ id: String(inst.id) }} search={{ focus: undefined }} className="btn btn-primary">
              <Icon name="refresh" size={14} /> Request a change
            </Link>
          )
        )}
        </div>
      </div>

      {openChange && (
        <div className="inst-banner" role="status">
          <Icon name="clock" size={16} />
          <div>
            <strong>Change in progress</strong> — <Link to="/onboarding/projects/$id" params={{ id: String(openChange.id) }}>request #{openChange.id}</Link>, {STATUS_MAP[openChange.status as ProjectStatus]?.label ?? openChange.status}.
            <ul>{openChange.changeSummary.map((line) => <li key={line}>{line}</li>)}</ul>
            The installation below changes when DevOps applies it.
          </div>
        </div>
      )}

      <section className="inst-section" aria-labelledby="inst-products">
        <h2 id="inst-products" className="admin-section-title"><Icon name="package" size={16} /> Products</h2>
        <div className="admin-table inst-products">
          <div className="admin-table-head"><div>Product</div><div>Status</div><div>Purchase no.</div><div>Sales order</div><div>Contract valid until</div><div>Since</div></div>
          {inst.products.map((p) => (
            <div key={p.id} className="admin-table-row" data-product={p.product}>
              <div className="strong">{p.name}</div>
              <div>
                {(() => {
                  const ending = endingOf(p.product);
                  if (ending?.status === "due") return <span className="badge badge-rejected">Switch-off pending</span>;
                  return <>
                    <span className={`badge ${p.status === "active" ? "badge-onboarded" : "badge-draft"}`}>{p.status === "active" ? "Active" : "Removed"}</span>
                    {ending && <span className="product-ending">Cancelled: active until {formatDay(lastActiveDay(ending.endsOn))}</span>}
                  </>;
                })()}
              </div>
              <div className="mono small">{p.purchaseNumber || "—"}</div>
              <div className="mono small">{p.salesOrderNumber || "—"}</div>
              <div className="small">{p.contractValidUntil ? date(p.contractValidUntil) : "—"}</div>
              <div className="small">{date(p.activatedAt)}{p.removedAt ? ` – ${date(p.removedAt)}` : ""}</div>
            </div>
          ))}
        </div>
        {active.length === 0 && <p className="text-muted small">No active product.</p>}
      </section>

      {(cancellations.data?.cancellations.length ?? 0) > 0 && (
        <section className="inst-section" aria-labelledby="inst-cancellations">
          <h2 id="inst-cancellations" className="admin-section-title"><Icon name="calendar" size={16} /> Cancellations</h2>
          <div className="cancellation-list">
            {cancellations.data!.cancellations.map((c) => <CancellationCard key={c.id} c={c} />)}
          </div>
        </section>
      )}
      {recording && (
        <RecordCancellationDialog installationId={inst.id} installationName={inst.name} onClose={() => setRecording(false)}
          products={active.map((p) => ({ id: p.product, name: p.name, taken: Boolean(endingOf(p.product)) }))} />
      )}

      <section className="inst-section" aria-labelledby="inst-facilities">
        <h2 id="inst-facilities" className="admin-section-title"><Icon name="mapPin" size={16} /> Car parks</h2>
        <div className="admin-table inst-facilities">
          <div className="admin-table-head"><div>Car park</div><div>Facility ID</div><div>City</div><div>Cell computer</div><div>Products here</div></div>
          {inst.facilities.map((f) => (
            <div key={f.id} className="admin-table-row" data-facility={f.key}>
              <div className="strong">{f.name || "—"}</div>
              <div className="mono small">{f.key}</div>
              <div className="small">{f.city || "—"}</div>
              <div className="small">{inst.cellComputers.find((c) => c.key === f.cellComputer)?.name ?? "—"}</div>
              <div className="small">{f.services.map((s) => inst.products.find((p) => p.product === s)?.name ?? s).join(", ") || "—"}</div>
            </div>
          ))}
          {inst.facilities.length === 0 && <div className="admin-table-row"><div className="text-muted">No car park recorded.</div></div>}
        </div>
      </section>

      <section className="inst-section" aria-labelledby="inst-cells">
        <h2 id="inst-cells" className="admin-section-title"><Icon name="cpu" size={16} /> Cell computers</h2>
        <div className="admin-table inst-cells">
          <div className="admin-table-head"><div>Cell computer</div><div>Cell ID</div><div>IP : port / URL</div><div>UI user</div><div>Device</div><div>Password</div></div>
          {inst.cellComputers.map((c) => (
            <div key={c.id} className="admin-table-row" data-cell={c.key}>
              <div className="strong">{c.name || c.key}</div>
              <div className="mono small">{c.cellId || "—"}</div>
              <div className="mono small cell-address">
                {c.ip && <span>{c.ip}{c.port ? `:${c.port}` : ""}</span>}
                {c.url && <span className="text-muted">{c.url}</span>}
                {!c.ip && !c.url && "—"}
              </div>
              <div className="mono small">{c.uiUserId || "—"}</div>
              <div className="mono small">{c.deviceId || "—"}</div>
              <div className="small">{c.passwordOnFile ? <><Icon name="lock" size={12} /> On file</> : <span className="text-warning">Missing</span>}</div>
            </div>
          ))}
        </div>
      </section>

      <div className="inst-two">
        <section className="inst-section" aria-labelledby="inst-customer">
          <h2 id="inst-customer" className="admin-section-title"><Icon name="building" size={16} /> Customer</h2>
          <dl className="channel-facts inst-facts">
            <dt>Company</dt><dd>{inst.customer.name}</dd>
            <dt>Operator ID</dt><dd className="mono">{inst.customer.operatorId ?? "—"}</dd>
            <dt>Email</dt><dd>{inst.customer.email || "—"}</dd>
            <dt>Phone</dt><dd>{inst.customer.phone || "—"}</dd>
            <dt>Address</dt><dd>{inst.customer.address || "—"}</dd>
            <dt>Account manager</dt><dd>{inst.accountManager ? `${inst.accountManager.name} · ${inst.accountManager.email}` : "Not assigned"}</dd>
            <dt>Locale</dt><dd>{[inst.lang, inst.currency, inst.vat ? `VAT ${inst.vat}%` : ""].filter(Boolean).join(" · ") || "—"}</dd>
            <dt>Version</dt><dd className="mono">{inst.version || "—"}</dd>
          </dl>
        </section>
        <section className="inst-section" aria-labelledby="inst-payment">
          <h2 id="inst-payment" className="admin-section-title"><Icon name="creditCard" size={16} /> Payment provider</h2>
          {inst.payment ? (
            <dl className="channel-facts inst-facts">
              <dt>Provider</dt><dd>{pspName || "—"}</dd>
              <dt>Methods</dt><dd>{inst.payment.methods.join(", ") || "—"}</dd>
              {Object.entries(inst.payment.fields).filter(([, v]) => v).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd className="mono">{v}</dd></Fragment>)}
              <dt>Credentials</dt><dd>{inst.payment.credentialsOnFile.length ? <><Icon name="lock" size={12} /> {inst.payment.credentialsOnFile.length} on file</> : "None"}</dd>
            </dl>
          ) : <p className="text-muted small">No payment provider — the products here take no payments.</p>}
        </section>
      </div>

      {inst.linkedUsers && <LinkedAccounts inst={inst} />}

      <section className="inst-section" aria-labelledby="inst-history">
        <h2 id="inst-history" className="admin-section-title"><Icon name="activity" size={16} /> Requests and history</h2>
        <ol className="inst-timeline">
          {inst.requests.filter((r) => OPEN.includes(r.status)).map((r) => (
            <li key={`r${r.id}`} className="pending">
              <div className="inst-timeline-head">
                <span className={`badge ${STATUS_MAP[r.status as ProjectStatus]?.cls ?? ""}`}>{STATUS_MAP[r.status as ProjectStatus]?.label ?? r.status}</span>
                <strong>{r.kind === "change" ? "Change requested" : "Onboarding requested"}</strong>
                <span className="text-muted small">
                  <Link to="/onboarding/projects/$id" params={{ id: String(r.id) }}>#{r.id}</Link> · {r.pm} · {date(r.createdAt)}
                </span>
              </div>
              {r.changeSummary.length > 0 && <ul>{r.changeSummary.map((l) => <li key={l}>{l}</li>)}</ul>}
            </li>
          ))}
          {inst.history.map((h) => (
            <li key={`h${h.id}`}>
              <div className="inst-timeline-head">
                <span className="badge badge-onboarded">Applied</span>
                <strong>{h.summary.length === 1 && h.summary[0] === "Onboarded" ? "Onboarded" : "Change applied"}</strong>
                <span className="text-muted small">{date(h.appliedAt)}{h.appliedBy ? ` · ${h.appliedBy}` : ""}{h.projectId ? ` · request #${h.projectId}` : ""}</span>
              </div>
              {!(h.summary.length === 1 && h.summary[0] === "Onboarded") && <ul>{h.summary.map((l) => <li key={l}>{l}</li>)}</ul>}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

/** Which user accounts belong to this customer company — and so see its installations. Administrators only. */
function LinkedAccounts({ inst }: { inst: InstallationDetail }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const link = useLinkCustomerUser({
    onSuccess: () => { setEmail(""); setError(""); },
    onError: (e) => setError(e instanceof ApiError ? e.fieldErrors?.email ?? e.message : e.message),
  });
  const unlink = useUnlinkCustomerUser();
  const submit = (e: FormEvent) => { e.preventDefault(); link.mutate({ customerId: inst.customer.id, email }); };
  return (
    <section className="inst-section" aria-labelledby="inst-accounts">
      <h2 id="inst-accounts" className="admin-section-title"><Icon name="users" size={16} /> Customer accounts</h2>
      <p className="admin-section-desc">Accounts linked to {inst.customer.name} see its installations and can request changes to them.</p>
      <div className="admin-table inst-accounts">
        {inst.linkedUsers!.map((u) => (
          <div key={u.id} className="admin-table-row" data-account={u.email}>
            <div className="strong">{u.name}</div>
            <div className="mono small">{u.email}</div>
            <div className="small">{u.roles.join(", ")}</div>
            <div className="row-actions">
              <button type="button" className="btn btn-ghost btn-sm" aria-label={`Unlink ${u.email}`} disabled={unlink.isPending}
                onClick={() => unlink.mutate({ customerId: inst.customer.id, userId: u.id })}>Unlink</button>
            </div>
          </div>
        ))}
        {inst.linkedUsers!.length === 0 && <div className="admin-table-row"><div className="text-muted">No account is linked yet.</div></div>}
      </div>
      <form className="inst-link" onSubmit={submit}>
        <Field label="Link an account" error={error} hint="The person's sign-in email; invite them first if they have no account">
          <input className="form-input" type="email" value={email} onChange={(e) => { setEmail(e.target.value); setError(""); }} placeholder="name@company.com" aria-label="Account email to link" />
        </Field>
        <button type="submit" className="btn btn-secondary btn-sm" disabled={!email.trim() || link.isPending}>Link account</button>
      </form>
    </section>
  );
}
