import { useEffect, useRef, useState } from "react";
import { ONBOARDING_COUNTRIES, type AuthUser } from "@service-hub/shared";
import { Icon } from "../../../components/Icon";
import { roleLabel } from "../../../data/display";
import { countryName, type CountryChoice } from "./countries";

/**
 * Which countries an account works on (shared/scope.ts). An access decision,
 * so only administrators set it, here: the person's own settings show it
 * read-only.
 */
export function CountryPicker({ value, onChange, error, idPrefix }: {
  value: CountryChoice; onChange: (next: CountryChoice) => void; error?: string | null; idPrefix: string;
}) {
  // A code the list doesn't offer (from a country template) stays choosable.
  const codes = [...new Set([...ONBOARDING_COUNTRIES.map((c) => c.code), ...value.countries])];
  const toggle = (code: string) => onChange({
    ...value,
    countries: value.countries.includes(code) ? value.countries.filter((c) => c !== code) : [...value.countries, code].sort(),
  });
  return (
    <fieldset className="country-picker" aria-describedby={error ? `${idPrefix}-error` : undefined}>
      <legend className="country-picker-legend">Countries this person works on <span className="req-mark">*</span></legend>
      <div className="country-picker-options">
        {codes.map((code) => (
          <label key={code} className={`country-chip${value.countries.includes(code) ? " on" : ""}${value.allCountries ? " muted" : ""}`}>
            <input type="checkbox" checked={value.countries.includes(code)} disabled={value.allCountries} onChange={() => toggle(code)} />
            {countryName(code)}
          </label>
        ))}
      </div>
      <label className="country-all">
        <input type="checkbox" checked={value.allCountries} onChange={(e) => onChange({ ...value, allCountries: e.target.checked })} />
        <span><strong>All countries</strong> — the exception, for people who work across every country</span>
      </label>
      {error && <div id={`${idPrefix}-error`} className="error-msg" role="alert">⚠ {error}</div>}
    </fieldset>
  );
}

/** Sets, or confirms, one account's countries. Saving unchanged confirms what the upgrade carried over. */
export function CountriesDialog({ user, saving, error, onSave, onClose }: {
  user: AuthUser; saving: boolean; error: string | null; onSave: (choice: CountryChoice) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [choice, setChoice] = useState<CountryChoice>({ countries: user.countries ?? [], allCountries: Boolean(user.allCountries) });
  const empty = !choice.allCountries && choice.countries.length === 0;
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="modal" onClose={onClose} aria-labelledby="countries-title">
      <div className="modal-head">
        <div className="icon-tile sm"><Icon name="globe" size={18} /></div>
        <div>
          <h2 id="countries-title" className="modal-title">Countries for {user.name}</h2>
          <p className="modal-desc">
            {roleLabel(user.roles[0])}s see and work on the requests and installations of their countries, whoever submitted them.
            {!user.countriesConfirmed && " These were carried over by the upgrade: check them and save to confirm."}
          </p>
        </div>
      </div>
      <CountryPicker idPrefix={`countries-${user.id}`} value={choice} onChange={setChoice}
        error={error ?? (empty ? "Choose at least one country, or All countries" : null)} />
      <div className="modal-actions">
        <button type="button" className="btn btn-secondary" onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={saving || empty} onClick={() => onSave(choice)}>
          {user.countriesConfirmed ? "Save countries" : "Confirm countries"}
        </button>
      </div>
    </dialog>
  );
}

