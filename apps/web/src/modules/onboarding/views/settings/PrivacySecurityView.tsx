import { AsyncSection } from "../../../../components/AsyncSection";
import { Icon } from "../../../../components/Icon";
import { useEndSessions, useMySessions, useMySignIns } from "../../../../queries";
import { UserSettingsTabs } from "./UserSettingsTabs";

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Where the person is signed in and when they signed in — both real: the
 * sessions the server holds and the sign-ins the audit trail recorded. A
 * session that looks unfamiliar can be ended here; then change the password.
 */
export function PrivacySecurityView() {
  const sessions = useMySessions();
  const signIns = useMySignIns();
  const end = useEndSessions();
  const others = (sessions.data ?? []).filter((s) => !s.current).length;

  return (
    <div className="fade-in settings-page">
      <UserSettingsTabs />
      <div className="settings-columns">
        <section className="card settings-card" aria-labelledby="sessions-title">
          <div className="settings-head">
            <h2 id="sessions-title" className="settings-title"><Icon name="monitor" size={16} /> Where you're signed in</h2>
            {others > 0 && (
              <button type="button" className="btn btn-secondary btn-sm" disabled={end.isPending} onClick={() => end.mutate(null)}>
                Sign out everywhere else
              </button>
            )}
          </div>
          <p className="settings-desc">Each browser you signed in with. If one isn't yours, sign it out and change your password.</p>
          <AsyncSection query={sessions} label="your sessions">
            {(list) => (
              <ul className="settings-list">
                {list.map((s) => (
                  <li key={s.id} data-session={s.current ? "current" : "other"}>
                    <div>
                      <strong>{s.device}</strong>{s.current && <span className="badge badge-onboarded settings-badge">This browser</span>}
                      <div className="small text-muted">Signed in {when(s.createdAt)} · expires {when(s.expiresAt)}</div>
                    </div>
                    {!s.current && (
                      <button type="button" className="btn btn-ghost btn-sm" disabled={end.isPending} onClick={() => end.mutate(s.id)}>Sign out</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </AsyncSection>
          {end.error && <div className="error-msg" role="alert">⚠ {end.error.message}</div>}
        </section>

        <section className="card settings-card" aria-labelledby="signins-title">
          <h2 id="signins-title" className="settings-title"><Icon name="clock" size={16} /> Recent sign-ins</h2>
          <p className="settings-desc">The last 20, failed attempts with your address included.</p>
          <AsyncSection query={signIns} label="your sign-ins">
            {(list) => list.length === 0 ? <p className="text-muted small">None recorded yet.</p> : (
              <ul className="settings-list compact">
                {list.map((s) => (
                  <li key={s.id} className={s.ok ? "" : "failed"}>
                    <span>{when(s.at)}</span>
                    <span className={s.ok ? "settings-ok" : "settings-failed"}>{s.ok ? "Signed in" : "Failed attempt"}</span>
                    <span className="mono small text-muted">{s.ip || "—"}</span>
                  </li>
                ))}
              </ul>
            )}
          </AsyncSection>
        </section>
      </div>
    </div>
  );
}
