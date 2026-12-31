import { useState } from "react";
import { countryOptions, grantableRoles, worksByCountry, type AuthUser } from "@service-hub/shared";
import type { InviteDraft, InviteDraftTextKey, UserRole } from "../../../types";
import { ROLE_COLORS, USER_ROLES, roleLabel } from "../../../data/display";
import { Icon } from "../../../components/Icon";
import { AsyncSection } from "../../../components/AsyncSection";
import { ApiError, type Invitation } from "../../../api";
import { useCreateUser, useDeleteUser, useIssueActivationLink, useIssuePasswordResetLink, useTemplates, useUpdateUser, useUsers } from "../../../queries";
import { InvitationDialog } from "./InvitationDialog";
import { CountriesDialog, CountryPicker } from "./CountryAccess";
import { RoleDialog } from "./RoleDialog";
import { useAuth } from "../../auth/useAuth";
import { countriesText, countryName, exportCountryAccess, needsCountryCheck, type CountryChoice } from "./countries";

type Invite = InviteDraft & CountryChoice;
const EMPTY_INVITE: Invite = { name: "", email: "", role: "Customer", partner: "", countries: [], allCountries: false };

/**
 * An account waiting for its person to choose a password reads as a pending
 * invitation whatever its stored status: before v1.18 "Activate" could mark
 * one active without a password.
 */
const shownStatus = (u: AuthUser) => (u.awaitingActivation ? "pending" : u.status);

/** "Today, 09:14" is friendlier than an ISO string for a table you scan. */
function formatLastLogin(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const when = new Date(iso);
  const today = new Date();
  const sameDay = when.toDateString() === today.toDateString();
  const time = when.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return sameDay ? `Today, ${time}` : when.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export function AdminUsers() {
  const query = useUsers();
  const users = query.data ?? [];
  const { user: me, can } = useAuth();
  // A team manager (v1.19) sees the same page for their own team: the server
  // lists only the accounts they manage and refuses anything outside it, so
  // this only decides what to offer.
  const team = !can("user:write");
  const grantable = USER_ROLES.filter((r) => grantableRoles(me?.permissions).includes(r));
  const templates = useTemplates().data ?? [];
  const teamCountries = !team ? null : me?.allCountries ? countryOptions(templates).map((c) => c.code) : (me?.countries ?? []);
  const emptyInvite: Invite = { ...EMPTY_INVITE, role: team ? "Requester" : EMPTY_INVITE.role };
  const [showInvite, setShowInvite] = useState(false);
  const [invite, setInvite] = useState<Invite>(emptyInvite);
  const [filter, setFilter] = useState<"all" | "check" | UserRole>("all");
  const [failure, setFailure] = useState<string | null>(null);
  const [editing, setEditing] = useState<AuthUser | null>(null);
  const [countryError, setCountryError] = useState<string | null>(null);
  const [exported, setExported] = useState<string | null>(null);
  // The link the administrator still has to pass on. Email isn't connected
  // yet, so this dialog is how a new user gets their way in.
  const [issued, setIssued] = useState<{ name: string; email: string; invitation: Invitation; kind?: "invitation" | "reset" } | null>(null);

  // Server state, so the write goes to the API and the list refreshes from it.
  // The server also refuses anything that would lock the platform out — the
  // last active administrator can't be demoted or deactivated.
  const createUser = useCreateUser({
    onSuccess: (result) => {
      setShowInvite(false); setInvite(emptyInvite); setFailure(null);
      if (result.invitation) setIssued({ name: result.user.name, email: result.user.email, invitation: result.invitation });
    },
    onError: (error) => setFailure(error instanceof ApiError ? error.message : "Couldn't invite that user"),
  });
  const updateUser = useUpdateUser({
    onError: (error) => setFailure(error instanceof ApiError ? error.message : "Couldn't update that user"),
    onSuccess: () => setFailure(null),
  });

  const issueLink = useIssueActivationLink({
    onError: (error) => setFailure(error instanceof ApiError ? error.message : "Couldn't create a new link"),
  });
  const resendLink = (user: { id: string; name: string; email: string }) =>
    issueLink.mutate(user.id, { onSuccess: (invitation) => setIssued({ name: user.name, email: user.email, invitation }) });
  // A lost password: there is no self-service reset while no mail service is
  // connected, so the administrator creates a one-time link to pass on.
  const issueReset = useIssuePasswordResetLink({
    onError: (error) => setFailure(error instanceof ApiError ? error.message : "Couldn't create a reset link"),
  });
  const resetLink = (user: { id: string; name: string; email: string }) =>
    issueReset.mutate(user.id, { onSuccess: (invitation) => setIssued({ name: user.name, email: user.email, invitation, kind: "reset" }) });

  // Any account but one's own (the server also keeps the last administrator).
  // A used one's name stays on its history; the confirmation says so, and
  // points at deactivating for someone who should only lose access.
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const deleteUser = useDeleteUser({
    onError: (error) => setFailure(error instanceof ApiError ? error.message : "Couldn't delete that account"),
    onSuccess: () => { setConfirmDelete(null); setFailure(null); },
  });
  const deletable = (u: AuthUser) => !team && u.id !== me?.id;

  const [roleEditing, setRoleEditing] = useState<AuthUser | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);
  const saveRole = useUpdateUser({
    onError: (error) => setRoleError(error instanceof ApiError ? error.message : "Couldn't save the role"),
    onSuccess: () => { setRoleEditing(null); setRoleError(null); },
  });

  const saveCountries = useUpdateUser({
    onError: (error) => setCountryError(error instanceof ApiError ? error.message : "Couldn't save the countries"),
    onSuccess: () => { setEditing(null); setCountryError(null); },
  });

  // Confirming what the v1.11 upgrade carried over is the administrator's.
  const toCheck = team ? [] : users.filter(needsCountryCheck);
  const filtered = filter === "all" ? users : filter === "check" ? toCheck : users.filter(u => u.roles.includes(filter));
  // A manager's invitations always carry countries, a customer's too: that is how the account stays in their team.
  const inviteByCountry = worksByCountry([invite.role]) || team;
  const inviteNeedsCountries = inviteByCountry && !invite.allCountries && invite.countries.length === 0;

  const sendInvite = () => {
    if (!invite.email || !invite.name || inviteNeedsCountries) return;
    createUser.mutate({
      email: invite.email, name: invite.name, partner: invite.partner, roles: [invite.role],
      ...(inviteByCountry ? { countries: invite.countries, allCountries: invite.allCountries } : {}),
    });
  };

  const toggleUserStatus = (id: string, status: string) =>
    updateUser.mutate({ id, patch: { status: status === "active" ? "inactive" : "active" } });

  return (
    <div className="fade-in">
      <div className="page-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <div className="page-title">{team ? "Your team" : "User Management"}</div>
          <div className="page-desc">
            {team
              ? `Invite and look after your team's requesters, partners and customers. What each person may do comes with their role. Your countries: ${me?.allCountries ? "all" : (me?.countries ?? []).map(countryName).join(", ")}.`
              : "Manage platform access, roles, and permissions."}
          </div>
        </div>
        <button className="btn btn-primary" onClick={() => setShowInvite(true)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Invite User
        </button>
      </div>

      {/* Invite form */}
      {showInvite && (
        <div className="fade-in" style={{ background: "var(--color-surface)", border: "2px solid var(--blue-bright)", borderRadius: 10, padding: 24, marginBottom: 24, boxShadow: "var(--shadow)" }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: "var(--navy)", marginBottom: 18 }}>Invite New User</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 16, marginBottom: 16 }}>
            {([
              { label: "Full Name", key: "name", placeholder: "e.g. Anna Schmidt" },
              { label: "Email Address", key: "email", placeholder: "anna@company.com" },
              { label: "Organisation / Partner", key: "partner", placeholder: "e.g. S&B DE" },
            ] as { label: string; key: InviteDraftTextKey; placeholder: string }[]).map(f => (
              <div key={f.key}>
                <div style={{ fontSize: 12, fontWeight: 600, color: "var(--gray-800)", marginBottom: 5 }}>{f.label}</div>
                <input
                  style={{ width: "100%", padding: "8px 12px", border: "1.5px solid var(--gray-200)", borderRadius: 7, fontFamily: "var(--font)", fontSize: 13, background: "var(--color-surface)", color: "var(--color-text)" }}
                  placeholder={f.placeholder}
                  value={invite[f.key]}
                  onChange={e => setInvite({ ...invite, [f.key]: e.target.value })}
                />
              </div>
            ))}
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--gray-800)", marginBottom: 5 }}>Role</div>
              <select
                style={{ width: "100%", padding: "8px 12px", border: "1.5px solid var(--gray-200)", borderRadius: 7, fontFamily: "var(--font)", fontSize: 13, background: "var(--color-surface)", color: "var(--color-text)" }}
                value={invite.role}
                onChange={e => setInvite({ ...invite, role: e.target.value as UserRole })}
              >
                {grantable.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
              </select>
            </div>
          </div>
          {inviteByCountry && (
            <div style={{ marginBottom: 16 }}>
              <CountryPicker idPrefix="invite-countries" value={invite} onChange={(c) => setInvite({ ...invite, ...c })} only={teamCountries}
                legend={invite.role === "Customer" ? "Country of this customer" : undefined}
                error={inviteNeedsCountries && invite.email && invite.name ? (team ? "Choose at least one country" : "Choose at least one country, or All countries") : null} />
            </div>
          )}
          <div style={{ display: "flex", gap: 10 }}>
            <button className="btn btn-primary" onClick={sendInvite} disabled={createUser.isPending || inviteNeedsCountries}>Create user &amp; invitation link</button>
            <button className="btn btn-secondary" onClick={() => setShowInvite(false)}>Cancel</button>
          </div>
        </div>
      )}

      {/* Stats row */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12, marginBottom: 20 }}>
        {[
          { label: "Total Users", value: users.length, color: "var(--navy)" },
          { label: "Active", value: users.filter(u => shownStatus(u) === "active").length, color: "var(--green)" },
          { label: "Customers / Operators", value: users.filter(u => u.roles.includes("Customer")).length, color: "var(--blue)" },
          { label: "Pending", value: users.filter(u => shownStatus(u) === "pending").length, color: "var(--amber)" },
        ].map((s, i) => (
          <div key={i} style={{ background: "var(--color-surface)", border: "1px solid var(--gray-200)", borderRadius: 8, padding: "14px 18px" }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--gray-400)", textTransform: "uppercase", letterSpacing: "0.8px" }}>{s.label}</div>
            <div style={{ fontSize: 28, fontWeight: 700, color: s.color, marginTop: 4 }}>{s.value}</div>
          </div>
        ))}
      </div>

      {toCheck.length > 0 && (
        <div className="notif-bar country-check-bar" role="status">
          <Icon name="globe" size={16} />
          <span>
            <strong>{toCheck.length} {toCheck.length === 1 ? "account needs its" : "accounts need their"} countries confirmed.</strong>{" "}
            Requesters and partners now see only their countries' requests and installations. The upgrade kept what each
            saw before; check and confirm each one.
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFilter("check")}>Show them</button>
        </div>
      )}

      {/* Filter tabs */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {(["all", ...(toCheck.length ? ["check" as const] : []), ...grantable] as ("all" | "check" | UserRole)[]).map(r => (
          <button key={r} onClick={() => setFilter(r)}
            style={{ padding: "5px 12px", borderRadius: 20, border: "1px solid", fontSize: 12, fontWeight: 600, cursor: "pointer", transition: "all 0.12s",
              background: filter === r ? "var(--navy)" : "var(--color-surface)",
              color: filter === r ? "white" : "var(--gray-600)",
              borderColor: filter === r ? "var(--navy)" : "var(--gray-200)" }}>
            {r === "all" ? "All Users" : r === "check" ? `Countries to confirm (${toCheck.length})` : roleLabel(r)}
          </button>
        ))}
        <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }}
          onClick={() => { const n = exportCountryAccess(users); setExported(`Exported ${n} accounts`); }}>
          <Icon name="download" size={14} /> Country access to Excel
        </button>
      </div>
      {exported && <div className="small text-muted" role="status" style={{ marginBottom: 10 }}>{exported}</div>}

      {failure && (
        <div className="error-msg" role="alert" style={{ marginBottom: 14 }}>⚠ {failure}</div>
      )}

      {/* User list */}
      <div style={{ background: "var(--color-surface)", border: "1px solid var(--gray-200)", borderRadius: 10, overflow: "hidden", boxShadow: "var(--shadow-sm)" }}>
        <div style={{ display: "grid", gridTemplateColumns: "2.3fr 2fr 1.1fr 1.1fr 1.6fr 1fr 104px", columnGap: 12, padding: "10px 18px", background: "var(--gray-50)", borderBottom: "1px solid var(--gray-200)" }}>
          {["User", "Email", "Role", "Organisation", "Countries", "Last Login", ""].map((h, i) => (
            <div key={i} style={{ fontSize: 11, fontWeight: 700, color: "var(--gray-400)", textTransform: "uppercase", letterSpacing: "0.8px" }}>{h}</div>
          ))}
        </div>
        <AsyncSection query={query} label="users">
          {() => <>
        {filtered.length === 0 && (
          <div className="small text-muted" style={{ padding: "18px" }}>
            {team && users.length === 0 ? "Nobody in your team yet. Invite your first colleague with Invite User." : "No accounts match this filter."}
          </div>
        )}
        {filtered.map((u, i) => (
          <div key={u.id} style={{ display: "grid", gridTemplateColumns: "2.3fr 2fr 1.1fr 1.1fr 1.6fr 1fr 104px", columnGap: 12, padding: "12px 18px", borderBottom: i < filtered.length - 1 ? "1px solid var(--gray-100)" : "none", alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div style={{ width: 34, height: 34, borderRadius: "50%", background: "var(--blue-mid)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, color: "var(--blue)", flexShrink: 0 }}>{u.initials}</div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: "var(--navy)" }}>{u.name}</div>
                <div style={{ fontSize: 11, color: shownStatus(u) === "active" ? "var(--green)" : shownStatus(u) === "pending" ? "var(--amber)" : "var(--gray-400)", fontWeight: 500 }}>
                  {shownStatus(u) === "active" ? "● Active" : shownStatus(u) === "pending" ? "◌ Pending invite" : "○ Inactive"}
                </div>
              </div>
            </div>
            <div style={{ fontSize: 12.5, color: "var(--gray-600)" }}>{u.email}</div>
            <div>
              <button type="button" className="badge plain role-edit" title="Change the role"
                aria-label={`Role of ${u.name}: ${roleLabel(u.roles[0])}. Change it`}
                onClick={() => { setRoleError(null); setRoleEditing(u); }}
                style={{ background: ROLE_COLORS[u.roles[0]]?.bg, color: ROLE_COLORS[u.roles[0]]?.color }}>
                {roleLabel(u.roles[0])}
              </button>
            </div>
            <div style={{ fontSize: 12.5, color: "var(--gray-600)" }}>{u.partner}</div>
            <div className="user-countries">
              {worksByCountry(u.roles) || team ? <>
                <button type="button" className="link-button" onClick={() => { setCountryError(null); setEditing(u); }} aria-label={`Countries for ${u.name}`}>
                  {countriesText(u)}
                </button>
                {needsCountryCheck(u) && <span className="badge plain country-confirm">To confirm</span>}
              </> : <span className="text-muted small">{u.roles.includes("Customer") ? "Own company" : "All (by role)"}</span>}
            </div>
            <div style={{ fontSize: 12, color: "var(--gray-400)" }}>{formatLastLogin(u.lastLoginAt)}</div>
            <div style={{ display: "flex", gap: 6 }}>
              {u.awaitingActivation && (
                <button type="button" className="btn btn-ghost btn-icon btn-sm" title="Copy a new invitation link" aria-label={`New invitation link for ${u.name}`}
                  onClick={() => resendLink(u)}>
                  <Icon name="mail" size={14} />
                </button>
              )}
              {!u.awaitingActivation && u.status === "active" && u.issuer === "local" && u.id !== me?.id && (
                <button type="button" className="btn btn-ghost btn-icon btn-sm" title="Create a password reset link" aria-label={`Password reset link for ${u.name}`}
                  onClick={() => resetLink(u)} disabled={issueReset.isPending}>
                  <Icon name="key" size={14} />
                </button>
              )}
              {/* Only the person activates an invitation, by choosing a password. */}
              {!u.awaitingActivation && (
                <button style={{ background: "none", border: "none", cursor: "pointer", fontSize: 11, color: "var(--gray-400)", fontWeight: 600, padding: "3px 6px", borderRadius: 5 }}
                  onClick={() => toggleUserStatus(u.id, u.status)} title={u.status === "active" ? "Deactivate" : "Activate"}
                  aria-label={`${u.status === "active" ? "Deactivate" : "Activate"} ${u.name}`}>
                  <Icon name={u.status === "active" ? "lock" : "check"} size={14} />
                </button>
              )}
              {deletable(u) && (
                <button type="button" className="btn btn-ghost btn-icon btn-sm" title="Delete this account"
                  aria-label={`Delete the account of ${u.name}`} aria-expanded={confirmDelete === u.id} onClick={() => setConfirmDelete(u.id)}>
                  <Icon name="trash" size={14} />
                </button>
              )}
            </div>
            {deletable(u) && confirmDelete === u.id && (
              <div className="draft-confirm user-delete-confirm" role="group" aria-label={`Confirm deleting the account of ${u.name}`}>
                {u.lastLoginAt
                  ? <>Delete {u.email}? Their name stays on the requests and history they took part in; their drafts and notifications are deleted. To only end their access, deactivate instead. This can't be undone.</>
                  : <>Delete {u.email}? It has never signed in. This can't be undone.</>}
                <button type="button" className="btn btn-danger btn-sm" disabled={deleteUser.isPending} onClick={() => deleteUser.mutate(u.id)}>
                  {deleteUser.isPending ? "Deleting…" : "Delete"}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDelete(null)}>Keep</button>
              </div>
            )}
          </div>
        ))}
          </>}
        </AsyncSection>
      </div>
      {issued && <InvitationDialog {...issued} onClose={() => setIssued(null)} />}
      {roleEditing && (
        <RoleDialog user={roleEditing} saving={saveRole.isPending} error={roleError} onClose={() => setRoleEditing(null)}
          grantable={grantable} only={teamCountries}
          onSave={(change) => saveRole.mutate({ id: roleEditing.id, patch: change })} />
      )}
      {editing && (
        <CountriesDialog user={editing} saving={saveCountries.isPending} error={countryError} onClose={() => setEditing(null)} only={teamCountries}
          onSave={(c) => saveCountries.mutate({ id: editing.id, patch: { countries: c.countries, allCountries: c.allCountries } })} />
      )}
    </div>
  );
}
