import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { isoCountries, passwordSchema, worksByCountry } from "@service-hub/shared";
import { countriesText } from "../../admin/countries";
import { Field } from "../../../../components/Field";
import { Icon } from "../../../../components/Icon";
import { ApiError, changePassword, updateMyProfile } from "../../../../api";
import { useOnboarding } from "../../context/onboardingContext";
import { UserSettingsTabs } from "./UserSettingsTabs";

const LANGUAGES = [
  { tag: "en-GB", name: "English" }, { tag: "de-DE", name: "Deutsch" }, { tag: "fr-FR", name: "Français" },
  { tag: "nl-NL", name: "Nederlands" }, { tag: "es-ES", name: "Español" },
];

/**
 * The person's own profile and password. What isn't theirs to change — their
 * address, roles and organisation — is shown, not offered: an administrator
 * changes those under User management.
 */
export function AccountSettingsView() {
  const { currentUser } = useOnboarding();
  const [first, ...rest] = currentUser.name.split(" ");
  // Fields start from what is on file; an empty one stays empty rather than
  // being filled with a guess that a save would then store.
  const [profile, setProfile] = useState({
    firstName: first ?? "", lastName: rest.join(" "),
    phone: currentUser.phone ?? "", jobTitle: currentUser.jobTitle ?? "", department: currentUser.department ?? "",
    country: currentUser.country ?? "", language: currentUser.language ?? "en-GB",
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState("");
  const set = (patch: Partial<typeof profile>) => { setProfile((p) => ({ ...p, ...patch })); setSaved(false); };

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!profile.firstName.trim()) { setSaveError("Enter your first name"); return; }
    setSaving(true);
    setSaveError("");
    try {
      await updateMyProfile({ ...profile, firstName: profile.firstName.trim(), lastName: profile.lastName.trim() });
      setSaved(true);
      // The header and menus show the name from the session: read it again.
      window.setTimeout(() => window.location.reload(), 900);
    } catch (error) {
      setSaveError(error instanceof ApiError ? error.message : "Your profile couldn't be saved. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fade-in settings-page">
      <UserSettingsTabs />
      <div className="settings-columns">
        <form className="card settings-card" onSubmit={(e) => void saveProfile(e)}>
          <h2 className="settings-title"><Icon name="user" size={16} /> Profile</h2>
          <p className="settings-desc">How you appear on requests, in their history and in notifications.</p>
          <div className="form-grid">
            <Field label="First name" required>
              <input className="form-input" value={profile.firstName} onChange={(e) => set({ firstName: e.target.value })} autoComplete="given-name" />
            </Field>
            <Field label="Last name">
              <input className="form-input" value={profile.lastName} onChange={(e) => set({ lastName: e.target.value })} autoComplete="family-name" />
            </Field>
            <Field label="Job title">
              <input className="form-input" value={profile.jobTitle} onChange={(e) => set({ jobTitle: e.target.value })} autoComplete="organization-title" />
            </Field>
            <Field label="Department">
              <input className="form-input" value={profile.department} onChange={(e) => set({ department: e.target.value })} />
            </Field>
            <Field label="Phone" hint="With the country code, e.g. +49 2166 454-0">
              <input className="form-input" value={profile.phone} onChange={(e) => set({ phone: e.target.value })} autoComplete="tel" />
            </Field>
            <Field label="Country you're based in">
              <select className="form-select" value={profile.country} onChange={(e) => set({ country: e.target.value })}>
                <option value="">Not set</option>
                {/* Where someone is based, not access: every country. */}
                {isoCountries().map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </select>
            </Field>
            {worksByCountry(currentUser.roles) && (
              // Which requests someone sees is an access decision: an administrator sets it.
              <Field label="Countries you work on" hint="Set by an administrator or your team manager — ask them to change it">
                <input className="form-input" value={countriesText(currentUser)} readOnly aria-readonly="true" />
              </Field>
            )}
            <Field label="Language">
              <select className="form-select" value={profile.language} onChange={(e) => set({ language: e.target.value })}>
                {LANGUAGES.map((l) => <option key={l.tag} value={l.tag}>{l.name}</option>)}
              </select>
            </Field>
          </div>
          <div className="settings-actions">
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save profile"}</button>
            {saved && <span className="settings-ok" role="status"><Icon name="check" size={14} /> Saved</span>}
            {saveError && <span className="error-msg" role="alert">⚠ {saveError}</span>}
          </div>
        </form>

        <div className="settings-side">
          <div className="card settings-card">
            <h2 className="settings-title"><Icon name="shield" size={16} /> Your account</h2>
            <dl className="settings-facts">
              <dt>E-mail</dt><dd>{currentUser.email}</dd>
              <dt>Organisation</dt><dd>{currentUser.partner || "Scheidt & Bachmann"}</dd>
              <dt>Last sign-in</dt><dd>{currentUser.lastLoginAt ? new Date(currentUser.lastLoginAt).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"}</dd>
            </dl>
            <p className="settings-desc">Your e-mail, roles and organisation are managed by an administrator.</p>
          </div>
          <PasswordCard />
        </div>
      </div>
    </div>
  );
}

/** Changing the password signs out every session, this one included. */
function PasswordCard() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ current: "", next: "", confirm: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ruleProblem = form.next ? passwordSchema.safeParse(form.next).error?.issues[0]?.message : undefined;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (!form.current) { setError("Enter your current password"); return; }
    if (ruleProblem || !form.next) { setError(ruleProblem ?? "Enter a new password"); return; }
    if (form.next !== form.confirm) { setError("The two new passwords don't match"); return; }
    setBusy(true);
    try {
      await changePassword(form.current, form.next);
      void navigate({ to: "/login" });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The password couldn't be changed. Try again.");
      setBusy(false);
    }
  };

  return (
    <form className="card settings-card" onSubmit={(e) => void submit(e)}>
      <h2 className="settings-title"><Icon name="lock" size={16} /> Password</h2>
      <p className="settings-desc">At least 12 characters, with upper- and lower-case letters and a digit. You will sign in again everywhere.</p>
      <Field label="Current password">
        <input type="password" className="form-input" value={form.current} autoComplete="current-password" onChange={(e) => setForm({ ...form, current: e.target.value })} />
      </Field>
      <Field label="New password" error={form.next ? ruleProblem : undefined}>
        <input type="password" className="form-input" value={form.next} autoComplete="new-password" onChange={(e) => setForm({ ...form, next: e.target.value })} />
      </Field>
      <Field label="Repeat the new password" error={form.confirm && form.confirm !== form.next ? "Doesn't match" : undefined}>
        <input type="password" className="form-input" value={form.confirm} autoComplete="new-password" onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
      </Field>
      <div className="settings-actions">
        <button type="submit" className="btn btn-secondary" disabled={busy}>{busy ? "Changing…" : "Change password"}</button>
        {error && <span className="error-msg" role="alert">⚠ {error}</span>}
      </div>
    </form>
  );
}
