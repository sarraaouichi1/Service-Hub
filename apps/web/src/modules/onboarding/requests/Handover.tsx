import { useState } from "react";
import { HANDOVER_FIELDS, type Handover, type Project } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { Field } from "../../../components/Field";
import { AsyncSection } from "../../../components/AsyncSection";
import { ApiError, revealHandoverSecret } from "../../../api";
import { useHandover, useUpdateHandover, useUpdateProject } from "../../../queries";
import { formatWhen } from "./formatWhen";

const EMPTY: Handover = { tenantName: "", clientId: "", clientSecret: "" };

/**
 * DevOps' last step on a new e-receipt onboarding: the tenant is set up, and
 * the credentials go to the requester with the deployment (Confluence flow,
 * steps 7–8). Nothing goes live without them.
 */
export function HandoverForm({ project: p, secondary }: { project: Project; secondary?: React.ReactNode }) {
  const [values, setValues] = useState<Handover>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const deploy = useUpdateProject({
    onSuccess: () => { setErrors({}); setFailure(null); },
    onError: (e) => {
      setErrors(e instanceof ApiError ? e.fieldErrors ?? {} : {});
      setFailure(e.message);
    },
  });
  const set = (key: keyof Handover, value: string) => {
    setValues((v) => ({ ...v, [key]: value }));
    // A message goes once the field it is about is filled in.
    if (value.trim()) setErrors(({ [key]: _gone, ...rest }) => (void _gone, rest));
  };
  const submit = () => {
    const missing = Object.fromEntries(HANDOVER_FIELDS.filter((f) => !values[f.key].trim()).map((f) => [f.key, f.missing]));
    if (Object.keys(missing).length) { setErrors(missing); return; }
    deploy.mutate({ id: p.id, patch: { status: "onboarded", version: p.version, handover: values } });
  };

  return (
    <div className="handover-form">
      <p>Set up the e-receipt tenant from the Configuration tab, then hand the credentials to {p.pm}. They are shown on this request to them and to DevOps only, and the request goes live.</p>
      <div className="form-grid">
        {HANDOVER_FIELDS.map((f) => (
          <Field key={f.key} label={f.label} required error={errors[f.key]}
            hint={f.secret ? "Shown to the requester only when they choose to see it; each time is recorded" : undefined}>
            <input className="form-input mono" value={values[f.key]} onChange={(e) => set(f.key, e.target.value)}
              type={f.secret ? "password" : "text"} autoComplete="off" />
          </Field>
        ))}
      </div>
      <div className="next-step-actions">
        <button type="button" className="btn btn-primary btn-deploy" disabled={deploy.isPending} onClick={submit}>
          <Icon name="check" size={13} /> {deploy.isPending ? "Completing…" : "Hand over credentials and complete deployment"}
        </button>
        {secondary}
      </div>
      {failure && <div className="error-msg" role="alert">⚠ {failure}</div>}
    </div>
  );
}

/**
 * The credentials DevOps handed over, on the request: to the requester, who
 * needs them, and to DevOps, who may correct them. The secret is fetched
 * only when someone asks to see or copy it.
 */
export function HandoverCard({ project: p, canEdit }: { project: Project; canEdit: boolean }) {
  const handover = useHandover(p.id, true);
  const [secret, setSecret] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const fetchSecret = async () => {
    if (secret !== null) return secret;
    const value = await revealHandoverSecret(p.id);
    setSecret(value);
    return value;
  };
  const show = async () => {
    try {
      if (!shown) await fetchSecret();
      setShown(!shown);
    } catch (e) { setNote(`Couldn't load the secret: ${(e as Error).message}. Try again.`); }
  };
  const copy = async (label: string, value: string | (() => Promise<string>)) => {
    try {
      await navigator.clipboard.writeText(typeof value === "string" ? value : await value());
      setNote(`${label} copied`);
    } catch { setNote(`Couldn't copy the ${label.toLowerCase()}. Select it and copy it by hand.`); }
  };

  return (
    <section className="handover-card" aria-labelledby="handover-title">
      <div className="handover-head">
        <h2 id="handover-title" className="admin-section-title"><Icon name="lock" size={16} /> e-receipt credentials</h2>
        {canEdit && !editing && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Correct</button>}
      </div>
      <AsyncSection query={handover} label="the credentials">
        {(h) => !h ? <p className="text-muted small">Not handed over yet.</p> : editing ? (
          <HandoverEdit project={p} current={h} onDone={(message) => { setEditing(false); setSecret(null); setShown(false); setNote(message); }} />
        ) : (
          <>
            <p className="small text-muted">Handed over by {h.handedOverBy}, {formatWhen(h.handedOverAt)}. Only you, DevOps and administrators see these.</p>
            <dl className="handover-facts">
              <dt>Tenant name</dt>
              <dd><span className="mono">{h.tenantName}</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copy("Tenant name", h.tenantName)} aria-label="Copy the tenant name"><Icon name="copy" size={13} /></button></dd>
              <dt>Client ID</dt>
              <dd><span className="mono">{h.clientId}</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copy("Client ID", h.clientId)} aria-label="Copy the client ID"><Icon name="copy" size={13} /></button></dd>
              <dt>Client secret</dt>
              <dd>
                <span className="mono" aria-live="polite">{shown && secret !== null ? secret : "••••••••••••"}</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void show()} aria-pressed={shown}>
                  <Icon name="eye" size={13} /> {shown ? "Hide" : "Show"}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copy("Client secret", fetchSecret)} aria-label="Copy the client secret"><Icon name="copy" size={13} /></button>
              </dd>
            </dl>
            <p className="small text-muted">Each time the secret is shown or copied is recorded in the audit log.</p>
          </>
        )}
      </AsyncSection>
      <div className="small" role="status" aria-live="polite">{note}</div>
    </section>
  );
}

function HandoverEdit({ project: p, current, onDone }: {
  project: Project; current: { tenantName: string; clientId: string }; onDone: (message: string) => void;
}) {
  const [values, setValues] = useState({ tenantName: current.tenantName, clientId: current.clientId, clientSecret: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const update = useUpdateHandover({
    onSuccess: (r) => onDone(r.changed ? "Credentials updated" : "Nothing changed"),
    onError: (e) => setErrors(e instanceof ApiError ? e.fieldErrors ?? { form: e.message } : { form: e.message }),
  });
  return (
    <div className="handover-form">
      <div className="form-grid">
        <Field label="Tenant name" required error={errors.tenantName}>
          <input className="form-input mono" value={values.tenantName} onChange={(e) => setValues((v) => ({ ...v, tenantName: e.target.value }))} />
        </Field>
        <Field label="Client ID" required error={errors.clientId}>
          <input className="form-input mono" value={values.clientId} onChange={(e) => setValues((v) => ({ ...v, clientId: e.target.value }))} />
        </Field>
        <Field label="Client secret" error={errors.clientSecret} hint="Leave blank to keep the one on file">
          <input className="form-input mono" type="password" autoComplete="off" value={values.clientSecret}
            onChange={(e) => setValues((v) => ({ ...v, clientSecret: e.target.value }))} />
        </Field>
      </div>
      {errors.form && <div className="error-msg" role="alert">⚠ {errors.form}</div>}
      <div className="next-step-actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={update.isPending} onClick={() => update.mutate({ id: p.id, body: values })}>
          {update.isPending ? "Saving…" : "Save credentials"}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onDone("")}>Cancel</button>
      </div>
    </div>
  );
}
