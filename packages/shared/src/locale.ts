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

/**
 * Every country an administrator may add, from the runtime's ISO 3166 data
 * (Node and every current browser carry it), so no list is kept by hand.
 * Groupings and test codes the data also names (EU, UN, XA…) are left out.
 */
const NOT_COUNTRIES = new Set(["EU", "EZ", "UN", "QO", "XA", "XB", "ZZ"]);
let countryCache: readonly { code: string; name: string }[] | null = null;
export function isoCountries(): readonly { code: string; name: string }[] {
  if (countryCache) return countryCache;
  const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "code" });
  const list: { code: string; name: string }[] = [];
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      if (NOT_COUNTRIES.has(code)) continue;
      const name = names.of(code);
      if (name && name !== code && name !== "Unknown Region") list.push({ code, name });
    }
  }
  countryCache = list.sort((x, y) => x.name.localeCompare(y.name, "en"));
  return countryCache;
}

/** Whether the code names a real country (ISO 3166-1 alpha-2). */
export const isCountryCode = (code: string | null | undefined) => isoCountries().some((c) => c.code === code);

/** "IT" → "Italy": the hub's own name when it has one ("United Kingdom", not "UK"), else the ISO name, else the code. */
export function countryNameOf(code: string | null | undefined): string {
  const upper = (code ?? "").toUpperCase();
  return ONBOARDING_COUNTRIES.find((c) => c.code === upper)?.name ?? isoCountries().find((c) => c.code === upper)?.name ?? upper;
}

/** Every ISO 4217 currency the runtime knows. */
let currencyCache: readonly string[] | null = null;
export function isoCurrencies(): readonly string[] {
  return (currencyCache ??= Intl.supportedValuesOf("currency"));
}

type TemplateLocale = Pick<CountryTemplate, "country" | "lang" | "currency">;

/**
 * The countries the hub works in: the built-in ten, then every country an
 * administrator has added a template for (v1.19). One list for the form, the
 * country access of User management and the profile, so a country added on
 * the Countries page appears everywhere at once.
 */
export function countryOptions(templates: readonly TemplateLocale[] = []): { code: string; name: string }[] {
  const builtIn = ONBOARDING_COUNTRIES.map((c) => ({ code: c.code as string, name: c.name as string }));
  const added = [...new Set(templates.map((t) => (t.country ?? "").toUpperCase()))]
    .filter((code) => isCountryCode(code) && !builtIn.some((c) => c.code === code))
    .map((code) => ({ code, name: countryNameOf(code) }))
    .sort((x, y) => x.name.localeCompare(y.name, "en"));
  return [...builtIn, ...added];
}

/** The language tags the form offers: the built-in ones and any a template uses. */
export function languageOptions(templates: readonly TemplateLocale[] = []): string[] {
  return [...new Set([...LANGUAGE_TAGS, ...templates.map((t) => t.lang).filter((l) => LANGUAGE_TAG.test(l ?? ""))])];
}

/** The currencies the form offers: the usual ones first, then any a template uses. */
export function currencyOptions(templates: readonly TemplateLocale[] = []): string[] {
  return [...new Set([...COMMON_CURRENCIES, ...templates.map((t) => (t.currency ?? "").toUpperCase()).filter((c) => isoCurrencies().includes(c))])];
}

/** en-GB, it-IT: what the language rule (rules.ts, id 5) accepts. */
export const LANGUAGE_TAG = /^[a-z]{2}-[A-Z]{2}$/;
/** The currencies offered first, and the ones the hub started with. */
export const COMMON_CURRENCIES = ["GBP", "EUR", "CHF", "USD", "CAD"] as const;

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
