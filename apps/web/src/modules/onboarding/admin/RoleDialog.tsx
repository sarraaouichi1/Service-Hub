import { useEffect, useRef, useState } from "react";
import { EXTERNAL_ROLES, roleChangeProblem, worksByCountry, type AuthUser, type UserRole } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { USER_ROLES, roleLabel } from "../../../data/display";
import { CountryPicker } from "./CountryAccess";
import type { CountryChoice } from "./countries";

/**
 * Changes one account's role. Permissions come with the role (rbac.ts), so
 * this is the only way to change what someone may do. A used account keeps to
 * its side (`roleChangeProblem`): only roles it may move to are offered, and
 * the server refuses the rest. A role that works by country is saved with its
 * countries, asked here in the same step.
 */
export function RoleDialog({ user, saving, error, onSave, onClose, grantable = USER_ROLES, only }: {
  user: AuthUser; saving: boolean; error: string | null;
  /** The roles the person changing it may give (`grantableRoles`): a team manager, the team's. */
  grantable?: readonly UserRole[];
  /** A team manager's countries: every account they manage keeps to them. */
  only?: readonly string[] | null;
  onSave: (change: { roles: UserRole[]; countries?: string[]; allCountries?: boolean }) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const current = user.roles[0];
  const [role, setRole] = useState<UserRole>(current);
  const [countries, setCountries] = useState<CountryChoice>({ countries: user.countries ?? [], allCountries: Boolean(user.allCountries) });
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  // Never used (never signed in): every role, since nothing about it is set
  // yet. The server also counts submitted requests as use and refuses then.
  const used = Boolean(user.lastLoginAt);
  const offered = USER_ROLES.filter((r) => grantable.includes(r) && !roleChangeProblem(user.roles, [r], { used }));
  // A manager's team keeps its countries whatever the role, customers too (scope.ts).
  const byCountry = worksByCountry([role]) || Boolean(only);
  const noCountries = byCountry && !countries.allCountries && countries.countries.length === 0;
  const unchanged = role === current && (!byCountry || (
    countries.allCountries === Boolean(user.allCountries) &&
    countries.countries.join() === [...(user.countries ?? [])].sort().join()));
  const external = (EXTERNAL_ROLES as readonly string[]).includes(current);

  return (
    <dialog ref={dialog} className="modal" onClose={onClose} aria-labelledby="role-title">
      <div className="modal-head">
        <div className="icon-tile sm"><Icon name="users" size={18} /></div>
        <div>
          <h2 id="role-title" className="modal-title">Role for {user.name}</h2>
          <p className="modal-desc">
            What {user.name.split(" ")[0]} may do comes with the role.
            {!used ? " This account has never signed in, so any role can be chosen."
              : external ? " A partner's or customer's account can only have a partner or customer role." : " An S&B account can have any S&B role."}
          </p>
        </div>
      </div>
      <label htmlFor={`role-${user.id}`} style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--gray-800)", marginBottom: 5 }}>Role</label>
      <select id={`role-${user.id}`} value={role} onChange={(e) => setRole(e.target.value as UserRole)}
        style={{ width: "100%", padding: "8px 12px", border: "1.5px solid var(--gray-200)", borderRadius: 7, fontFamily: "var(--font)", fontSize: 13, background: "var(--color-surface)", color: "var(--color-text)" }}>
        {offered.map((r) => <option key={r} value={r}>{roleLabel(r)}{r === current ? " (current)" : ""}</option>)}
      </select>
      {byCountry && (
        <div style={{ marginTop: 16 }}>
          <CountryPicker idPrefix={`role-countries-${user.id}`} value={countries} onChange={setCountries} only={only}
            error={noCountries ? (only ? "Choose at least one country" : "Choose at least one country, or All countries") : null} />
        </div>
      )}
      {role !== current && user.status === "active" && (
        <p className="small text-muted" style={{ marginTop: 12 }}>
          {user.name} is signed out on every device and signs in again with the new rights.
        </p>
      )}
      {error && <div className="error-msg" role="alert" style={{ marginTop: 12 }}>⚠ {error}</div>}
      <div className="modal-actions">
        <button type="button" className="btn btn-secondary" onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={saving || unchanged || noCountries}
          onClick={() => onSave(byCountry ? { roles: [role], ...countries } : { roles: [role] })}>
          {saving ? "Saving…" : "Save role"}
        </button>
      </div>
    </dialog>
  );
}
