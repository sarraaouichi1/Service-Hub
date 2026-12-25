import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { accountManagerInputSchema, type AccountManager, type AccountManagerInput, type OutboundMessage } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { Field } from "../../../components/Field";
import { AsyncSection } from "../../../components/AsyncSection";
import { ApiError, messageEmlUrl } from "../../../api";
import {
  useAccountManagers, useClearMessages, useDeleteAccountManager, useMessage, useMessages, useMessagingStatus,
  useSaveAccountManager, useSaveTeamsWebhook, useSendTestEmail, useSendTestTeams,
} from "../../../queries";
import { useAuth } from "../../auth/useAuth";

const EVENT_LABEL: Record<string, string> = {
  "delivery-check": "Delivery Check",
  "ready-for-deployment": "Ready for deployment",
  onboarded: "Onboarded",
  test: "Test",
};

const STATUS: Record<OutboundMessage["status"], { label: string; cls: string; hint: string }> = {
  sent: { label: "Sent", cls: "badge-onboarded", hint: "Accepted by the mail server or Teams" },
  logged: { label: "Logged only", cls: "badge-draft", hint: "No channel is connected, so it was recorded here instead of sent" },
  failed: { label: "Failed", cls: "badge-danger", hint: "The channel refused it — see the reason" },
};

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * Who gets told what, and how: each partner's Account Manager, the email and
 * Teams channels, and a log of every message the hub sent or would have sent.
 */
export function AdminNotifications() {
  const { can } = useAuth();
  const manage = can("notification:manage");
  return (
    <div className="fade-in">
      <div className="page-header">
        <div>
          <div className="page-title">Email and Teams</div>
          <div className="page-desc">
            Account managers are emailed when a partner's project reaches the Delivery Check, is ready for deployment and is onboarded.
            Each step is also posted to Teams and shown in the hub to whoever acts next.
          </div>
        </div>
      </div>
      <AccountManagersSection />
      {manage && <ChannelsSection />}
      {manage && <MessageLogSection />}
    </div>
  );
}

// ── Account managers ───────────────────────────────────────────────────────
function AccountManagersSection() {
  const { can } = useAuth();
  const query = useAccountManagers();
  const remove = useDeleteAccountManager();
  const [editing, setEditing] = useState<AccountManagerInput | null>(null);
  const canWrite = can("account-manager:write");

  return (
    <section className="admin-section" aria-labelledby="am-title">
      <div className="admin-section-head">
        <div>
          <h2 id="am-title" className="admin-section-title"><Icon name="users" size={16} /> Account managers</h2>
          <p className="admin-section-desc">Matched to projects by partner. Each receives the workflow emails for the partners they look after.</p>
        </div>
        {canWrite && (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing({ partner: "", name: "", email: "" })}>
            <Icon name="plus" size={14} /> Assign account manager
          </button>
        )}
      </div>
      <AsyncSection query={query} label="account managers">
        {({ accountManagers, partners }) => {
          const byPartner = new Map(accountManagers.map((a) => [a.partner, a]));
          return (
            <div className="admin-table am-table">
              <div className="admin-table-head"><div>Partner / country organisation</div><div>Account manager</div><div>Email</div><div /></div>
              {partners.map((partner) => {
                const am: AccountManager | undefined = byPartner.get(partner);
                return (
                  <div key={partner} className="admin-table-row" data-partner={partner}>
                    <div className="strong">{partner}</div>
                    <div>{am ? am.name : <span className="text-warning"><Icon name="alert" size={13} /> Not assigned</span>}</div>
                    <div className="mono small">{am?.email ?? "—"}</div>
                    <div className="row-actions">
                      {canWrite && (
                        <button type="button" className="btn btn-secondary btn-sm" aria-label={`${am ? "Change" : "Assign"} account manager for ${partner}`}
                          onClick={() => setEditing(am ? { partner, name: am.name, email: am.email } : { partner, name: "", email: "" })}>
                          {am ? "Change" : "Assign"}
                        </button>
                      )}
                      {canWrite && am && (
                        <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove account manager for ${partner}`}
                          disabled={remove.isPending} onClick={() => remove.mutate(am.id)}>
                          <Icon name="trash" size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              {editing && <AccountManagerDialog initial={editing} partners={partners} onClose={() => setEditing(null)} />}
            </div>
          );
        }}
      </AsyncSection>
    </section>
  );
}

function AccountManagerDialog({ initial, partners, onClose }: { initial: AccountManagerInput; partners: string[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useSaveAccountManager({
    onSuccess: () => dialog.current?.close(),
    onError: (error) => setErrors(error instanceof ApiError && error.fieldErrors ? error.fieldErrors : { form: error.message }),
  });
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = accountManagerInputSchema.safeParse(values);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[String(issue.path[0])] ??= issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    save.mutate(parsed.data);
  };
  const set = (key: keyof AccountManagerInput) => (e: ChangeEvent<HTMLInputElement>) => {
    setValues((v) => ({ ...v, [key]: e.target.value }));
    setErrors((er) => ({ ...er, [key]: "" }));
  };

  return (
    <dialog ref={dialog} className="modal" onClose={onClose} aria-labelledby="am-dialog-title">
      <form onSubmit={submit} noValidate>
        <div className="modal-head">
          <div className="icon-tile sm"><Icon name="user" size={18} /></div>
          <div>
            <h2 id="am-dialog-title" className="modal-title">{initial.name ? "Change account manager" : "Assign account manager"}</h2>
            <p className="modal-desc">They will be emailed at each workflow step for this partner's projects.</p>
          </div>
        </div>
        <div className="stack" style={{ gap: "var(--space-4)" }}>
          <Field label="Partner / country organisation" required error={errors.partner} hint="Pick a partner the hub knows, or type a new one">
            <input className="form-input" list="am-partners" value={values.partner} onChange={set("partner")} readOnly={Boolean(initial.partner)} />
          </Field>
          <datalist id="am-partners">{partners.map((p) => <option key={p} value={p} />)}</datalist>
          <Field label="Name" required error={errors.name}>
            <input className="form-input" value={values.name} onChange={set("name")} placeholder="e.g. Anna Schmidt" autoComplete="off" />
          </Field>
          <Field label="Email" required error={errors.email}>
            <input className="form-input" type="email" value={values.email} onChange={set("email")} placeholder="name@scheidt-bachmann.de" autoComplete="off" />
          </Field>
          {errors.form && <div className="error-msg" role="alert">⚠ {errors.form}</div>}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </dialog>
  );
}

// ── Channels ───────────────────────────────────────────────────────────────
function ResultLine({ message }: { message: OutboundMessage | null }) {
  if (!message) return null;
  const tone = message.status === "sent" ? "success" : message.status === "failed" ? "danger" : "muted";
  const text = message.status === "sent"
    ? message.channel === "email" ? `Sent to ${message.recipient} — check the inbox (and the junk folder).` : "Posted — check the Teams channel."
    : message.status === "logged"
      ? "Not connected, so nothing left the hub. The message is in the log below, where you can open it."
      : `Failed: ${message.error}`;
  return <div className={`channel-result ${tone}`} role="status">{text}</div>;
}

function ChannelsSection() {
  const { user } = useAuth();
  const status = useMessagingStatus();
  const [to, setTo] = useState(user?.email ?? "");
  const [toError, setToError] = useState("");
  const [emailResult, setEmailResult] = useState<OutboundMessage | null>(null);
  const [teamsResult, setTeamsResult] = useState<OutboundMessage | null>(null);
  const [webhook, setWebhook] = useState("");
  const [webhookError, setWebhookError] = useState("");
  const testEmail = useSendTestEmail({
    onSuccess: (m) => { setEmailResult(m); setToError(""); },
    onError: (e) => setToError(e instanceof ApiError ? e.fieldErrors?.to ?? e.message : e.message),
  });
  const testTeams = useSendTestTeams({ onSuccess: setTeamsResult });
  const saveWebhook = useSaveTeamsWebhook({
    onSuccess: () => { setWebhook(""); setWebhookError(""); },
    onError: (e) => setWebhookError(e instanceof ApiError ? e.fieldErrors?.webhookUrl ?? e.message : e.message),
  });

  return (
    <section className="admin-section" aria-labelledby="channels-title">
      <div className="admin-section-head">
        <div>
          <h2 id="channels-title" className="admin-section-title"><Icon name="mail" size={16} /> Delivery channels</h2>
          <p className="admin-section-desc">Until a channel is connected, messages are recorded in the log below instead of sent, so the workflow can be shown without one.</p>
        </div>
      </div>
      <AsyncSection query={status} label="the delivery settings">
        {(s) => (
          <div className="channel-grid">
            <div className="channel-card" data-channel="email">
              <div className="channel-head">
                <span className="channel-name"><Icon name="mail" size={16} /> Email</span>
                <span className={`badge ${s.email.connected ? "badge-onboarded" : "badge-draft"}`}>{s.email.connected ? "Connected" : "Not connected"}</span>
              </div>
              <dl className="channel-facts">
                <dt>Mail server</dt><dd className="mono">{s.email.server ?? "—"}</dd>
                <dt>Sender</dt><dd>{s.email.from}</dd>
              </dl>
              {!s.email.connected && (
                <p className="channel-help">To send for real, set <code>SMTP_HOST</code>, <code>SMTP_PORT</code>, <code>SMTP_USER</code>, <code>SMTP_PASS</code> and <code>MAIL_FROM</code> in the API's <code>.env</code> (IT has the values) and restart.</p>
              )}
              <form className="channel-test" onSubmit={(e) => { e.preventDefault(); testEmail.mutate(to); }}>
                <Field label="Send a test email to" error={toError}>
                  <input className="form-input" type="email" value={to} onChange={(e) => { setTo(e.target.value); setToError(""); }} aria-label="Test email address" />
                </Field>
                <button type="submit" className="btn btn-secondary btn-sm" disabled={testEmail.isPending}>
                  <Icon name="mail" size={14} /> {testEmail.isPending ? "Sending…" : "Send test email"}
                </button>
              </form>
              <ResultLine message={emailResult} />
            </div>

            <div className="channel-card" data-channel="teams">
              <div className="channel-head">
                <span className="channel-name"><Icon name="users" size={16} /> Microsoft Teams</span>
                <span className={`badge ${s.teams.connected ? "badge-onboarded" : "badge-draft"}`}>{s.teams.connected ? "Connected" : "Not connected"}</span>
              </div>
              <p className="channel-help">
                In the Teams channel: <strong>⋯ → Workflows → “Post to a channel when a webhook request is received”</strong>, then paste the link it gives you here.
              </p>
              {s.teams.source === "environment" ? (
                <p className="channel-help">Set by <code>TEAMS_WEBHOOK_URL</code> in the API's environment.</p>
              ) : (
                <form className="channel-test" onSubmit={(e) => { e.preventDefault(); saveWebhook.mutate(webhook); }}>
                  <Field label="Channel webhook link" error={webhookError} hint={s.teams.connected ? "A link is saved. Paste a new one to replace it." : undefined}>
                    <input className="form-input mono" value={webhook} onChange={(e) => { setWebhook(e.target.value); setWebhookError(""); }}
                      placeholder={s.teams.connected ? "•••••••• saved" : "https://…logic.azure.com/workflows/…"} autoComplete="off" aria-label="Teams webhook link" />
                  </Field>
                  <div className="row" style={{ gap: 8 }}>
                    <button type="submit" className="btn btn-secondary btn-sm" disabled={!webhook.trim() || saveWebhook.isPending}>Save link</button>
                    {s.teams.source === "hub" && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => saveWebhook.mutate("")}>Disconnect</button>
                    )}
                  </div>
                </form>
              )}
              <div className="channel-test">
                <button type="button" className="btn btn-secondary btn-sm" disabled={testTeams.isPending} onClick={() => testTeams.mutate()}>
                  <Icon name="zap" size={14} /> {testTeams.isPending ? "Posting…" : "Send test message"}
                </button>
              </div>
              <ResultLine message={teamsResult} />
            </div>
          </div>
        )}
      </AsyncSection>
    </section>
  );
}

// ── Message log ────────────────────────────────────────────────────────────
function MessageLogSection() {
  const query = useMessages();
  const clear = useClearMessages();
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section className="admin-section" aria-labelledby="log-title">
      <div className="admin-section-head">
        <div>
          <h2 id="log-title" className="admin-section-title"><Icon name="list" size={16} /> Message log</h2>
          <p className="admin-section-desc">Every email and Teams message, newest first. Open one to see exactly what was sent.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" disabled={clear.isPending || !query.data?.length} onClick={() => clear.mutate()}>
          <Icon name="trash" size={13} /> Clear log
        </button>
      </div>
      <AsyncSection query={query} label="the message log">
        {(messages) => messages.length === 0 ? (
          <div className="empty-panel">No messages yet. Submit an onboarding request, or send a test above.</div>
        ) : (
          <div className="admin-table log-table">
            <div className="admin-table-head"><div>When</div><div>Channel</div><div>Step</div><div>To</div><div>Subject</div><div>Status</div><div /></div>
            {messages.map((m) => (
              <div key={m.id} className="admin-table-row" data-message={m.id}>
                <div className="small">{when(m.createdAt)}</div>
                <div><Icon name={m.channel === "email" ? "mail" : "users"} size={14} /> {m.channel === "email" ? "Email" : "Teams"}</div>
                <div className="small">{EVENT_LABEL[m.event] ?? m.event}</div>
                <div className="small mono">{m.recipient}</div>
                <div className="strong small">{m.subject}</div>
                <div>
                  <span className={`badge ${STATUS[m.status].cls}`} title={m.error ?? STATUS[m.status].hint}>{STATUS[m.status].label}</span>
                </div>
                <div className="row-actions">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(m.id)} aria-label={`Open message ${m.subject}`}>Open</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </AsyncSection>
      {open !== null && <MessageDialog id={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

interface CardBlock { type: string; text?: string; facts?: { title: string; value: string }[] }

function MessageDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const query = useMessage(id);
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="modal modal-wide" onClose={onClose} aria-labelledby="message-title">
      <AsyncSection query={query} label="the message">
        {(m) => {
          const card = (m.payload as { attachments?: { content?: { body?: CardBlock[]; actions?: { title: string; url: string }[] } }[] } | null)?.attachments?.[0]?.content;
          return (
            <>
              <div className="modal-head">
                <div className="icon-tile sm"><Icon name={m.channel === "email" ? "mail" : "users"} size={18} /></div>
                <div>
                  <h2 id="message-title" className="modal-title">{m.subject}</h2>
                  <p className="modal-desc">
                    {m.channel === "email" ? `To ${m.recipient}` : m.recipient} · {when(m.createdAt)} ·{" "}
                    <span className={`badge ${STATUS[m.status].cls}`}>{STATUS[m.status].label}</span>
                  </p>
                  {m.error && <div className="error-msg" role="alert" style={{ marginTop: 8 }}>⚠ {m.error}</div>}
                </div>
              </div>
              {m.channel === "email" ? (
                // Sandboxed: the email is rendered as HTML but can't run script or reach the page.
                <iframe className="email-preview" title="Email preview" sandbox="" srcDoc={m.html} />
              ) : (
                <div className="teams-preview">
                  {card?.body?.map((b, i) => b.facts ? (
                    <dl key={i} className="teams-facts">{b.facts.map((f) => <div key={f.title}><dt>{f.title}</dt><dd>{f.value}</dd></div>)}</dl>
                  ) : <div key={i} className={i === 1 ? "teams-title" : i === 0 ? "teams-eyebrow" : "teams-text"}>{b.text}</div>)}
                  {card?.actions?.map((a) => <span key={a.title} className="teams-action">{a.title}</span>)}
                </div>
              )}
              <div className="modal-actions">
                {m.channel === "email" && (
                  <a className="btn btn-secondary" href={messageEmlUrl(m.id)} download>
                    <Icon name="download" size={14} /> Download .eml (opens in Outlook)
                  </a>
                )}
                <button type="button" className="btn btn-primary" onClick={() => dialog.current?.close()}>Close</button>
              </div>
            </>
          );
        }}
      </AsyncSection>
    </dialog>
  );
}
