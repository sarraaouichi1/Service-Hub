import type { CountryTemplate } from "./domain.js";
import { PSP_DEFINITIONS } from "./psp.js";

/**
 * The countries the onboarding form offers, and the locale each one implies
 * when no country template says otherwise. An administrator's template wins
 * field by field; these keep a country without a template from filling
 * nothing at all.
 *
 * VAT is the standard rate as a whole number (the rule requires one). It is
 * left blank where there is no single whole-number rate to assume: Switzerland
 * (8.1 %) and the US and Canada (set per state or province).
 */
export const ONBOARDING_COUNTRIES = [
  { code: "GB", name: "United Kingdom", lang: "en-GB", currency: "GBP", vat: "20" },
  { code: "DE", name: "Germany", lang: "de-DE", currency: "EUR", vat: "19" },
  { code: "FR", name: "France", lang: "fr-FR", currency: "EUR", vat: "20" },
  { code: "NL", name: "Netherlands", lang: "nl-NL", currency: "EUR", vat: "21" },
  { code: "CH", name: "Switzerland", lang: "de-CH", currency: "CHF", vat: "" },
  { code: "AT", name: "Austria", lang: "de-AT", currency: "EUR", vat: "20" },
  { code: "BE", name: "Belgium", lang: "nl-BE", currency: "EUR", vat: "21" },
  { code: "ES", name: "Spain", lang: "es-ES", currency: "EUR", vat: "21" },
  { code: "US", name: "United States", lang: "en-US", currency: "USD", vat: "" },
  { code: "CA", name: "Canada", lang: "en-CA", currency: "CAD", vat: "" },
] as const;

/** Every language the form offers: each country's default, and the other languages those countries speak. */
export const LANGUAGE_TAGS = [
  "en-GB", "en-US", "en-CA", "fr-CA", "de-DE", "de-AT", "de-CH", "fr-CH",
  "fr-FR", "fr-BE", "nl-NL", "nl-BE", "es-ES",
] as const;

/** The locale fields a country fills in. */
export type LocaleField = "lang" | "currency" | "vat" | "psp";
export type LocaleDefaults = Record<LocaleField, string>;

/** A template stores a PSP by name ("Fiserv"); the form stores its id ("fiserv"). */
export function pspIdFor(value: string | undefined): string {
  const v = (value ?? "").trim().toLowerCase();
  if (!v) return "";
  // "Fiserv / Telecash" answers to either name: the web pay sheet heads its block "Telecash".
  const match = PSP_DEFINITIONS.find((p) => p.id === v || p.name.toLowerCase() === v || p.name.toLowerCase().split("/").some((n) => n.trim() === v));
  return match?.id ?? "";
}

/**
 * What choosing a country fills in: its template's values where it has them
 * (an active template over a draft one), the built-in defaults otherwise.
 */
export function countryDefaults(code: string | undefined, templates: readonly Pick<CountryTemplate, "country" | "lang" | "currency" | "vat" | "psp" | "status">[] = []): LocaleDefaults {
  const upper = (code ?? "").toUpperCase();
  const builtIn = ONBOARDING_COUNTRIES.find((c) => c.code === upper);
  const candidates = templates.filter((t) => t.country?.toUpperCase() === upper);
  const template = candidates.find((t) => t.status === "active") ?? candidates[0];
  return {
    lang: template?.lang || builtIn?.lang || "",
    currency: template?.currency || builtIn?.currency || "",
    vat: template?.vat ?? builtIn?.vat ?? "",
    psp: pspIdFor(template?.psp),
  };
}

/**
 * The fields to set when the country changes from `values.country` to `next`.
 * A value still equal to what the previous country filled in (or empty) was
 * never the person's choice, so it follows the new country; anything they
 * picked themselves stays. The PSP is only ever filled when empty: switching
 * provider would strand the credentials entered for the old one.
 */
export function localeForCountryChange(
  values: Partial<Record<LocaleField | "country", unknown>>,
  next: string,
  templates: Parameters<typeof countryDefaults>[1] = [],
): Partial<Record<LocaleField, string>> {
  const before = values.country ? countryDefaults(String(values.country), templates) : null;
  const after = countryDefaults(next, templates);
  const changes: Partial<Record<LocaleField, string>> = {};
  for (const field of ["lang", "currency", "vat"] as const) {
    const current = String(values[field] ?? "");
    const untouched = current === "" || (before !== null && current === before[field]);
    if (untouched && current !== after[field]) changes[field] = after[field];
  }
  if (!values.psp && after.psp) changes.psp = after.psp;
  return changes;
}
