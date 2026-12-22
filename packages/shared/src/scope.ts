import { ROLE_PERMISSIONS, can, type Permission } from "./rbac.js";
import type { UserRole } from "./domain.js";
import { ONBOARDING_COUNTRIES } from "./locale.js";

/**
 * Who sees and works on which requests and installations — the one rule both
 * the API and the screens follow.
 *
 * - `project:read-any` (the ISA team, DevOps, reviewers, administrators): all.
 * - `project:read-country` (requesters, partners): the requests and
 *   installations of their countries, whoever submitted them, so a colleague
 *   can carry on while the submitter is away. An account set to "All
 *   countries" is the exception that sees every one. Which countries is set by
 *   an administrator; an account without any sees only its own requests.
 * - Anyone: what they submitted, and their own customer company's requests.
 */
export interface ScopeUser {
  id: string;
  permissions: readonly Permission[];
  customerId?: number | null;
  countries?: readonly string[];
  allCountries?: boolean;
}

export interface ScopedRequest {
  createdById: string | null;
  customerId?: number | null;
  country?: string | null;
}

/** The names and spellings stored before codes were used everywhere. */
const ALIASES: Record<string, string> = {
  UK: "GB", "GREAT BRITAIN": "GB", ENGLAND: "GB", SCOTLAND: "GB", WALES: "GB",
  DEUTSCHLAND: "DE", HOLLAND: "NL", "THE NETHERLANDS": "NL", USA: "US", "UNITED STATES OF AMERICA": "US",
  SCHWEIZ: "CH", SUISSE: "CH", "ÖSTERREICH": "AT", BELGIQUE: "BE", "BELGIË": "BE", "ESPAÑA": "ES",
};

/** "UK", "Germany", " de " → "GB", "DE", "DE". Anything else two letters long is taken as a code; the rest is "". */
export function normalizeCountry(value: string | null | undefined): string {
  const v = (value ?? "").trim().toUpperCase();
  if (!v) return "";
  if (ALIASES[v]) return ALIASES[v];
  const named = ONBOARDING_COUNTRIES.find((c) => c.name.toUpperCase() === v);
  if (named) return named.code;
  return /^[A-Z]{2}$/.test(v) ? v : "";
}

/**
 * The countries an organisation's name names, as whole words ("S&B UK" → GB,
 * "Partner Benelux NL" → NL; "Berlin" is not Belgium). Only to propose
 * countries for accounts that had none: an administrator confirms them.
 */
export function countriesNamedIn(text: string | null | undefined): string[] {
  const words = (text ?? "").toUpperCase().split(/[^A-Z\u00C0-\u017F]+/).filter(Boolean);
  const found = new Set<string>();
  for (const w of words) {
    const code = ALIASES[w] ?? ONBOARDING_COUNTRIES.find((c) => c.code === w || c.name.toUpperCase() === w)?.code;
    if (code) found.add(code);
  }
  return [...found];
}

/** Whether this person sees every request and installation. */
export function seesEveryCountry(user: ScopeUser): boolean {
  return can(user.permissions, "project:read-any") || (can(user.permissions, "project:read-country") && Boolean(user.allCountries));
}

/** Whether the request is in one of this person's countries (an "All countries" account: every one). */
export function inCountryTeam(user: ScopeUser, request: Pick<ScopedRequest, "country">): boolean {
  if (!can(user.permissions, "project:read-country")) return false;
  if (user.allCountries) return true;
  const country = normalizeCountry(request.country);
  return Boolean(country) && (user.countries ?? []).includes(country);
}

/**
 * Whether this person is on the request's own side: its submitter, a colleague
 * of the same customer company, or a requester or partner of its country.
 * They may do what its submitter may — answer, correct and resubmit, withdraw,
 * read the e-receipt credentials — and are told what the submitter is told.
 */
export function actsForRequest(user: ScopeUser, request: ScopedRequest): boolean {
  return request.createdById === user.id
    || (user.customerId != null && request.customerId === user.customerId)
    || inCountryTeam(user, request);
}

/** Whether this person may see the request at all. */
export function canSeeRequest(user: ScopeUser, request: ScopedRequest): boolean {
  return seesEveryCountry(user) || actsForRequest(user, request);
}

/** Whether these roles work by country (project:read-country), so the account needs its countries set. */
export function worksByCountry(roles: readonly string[]): boolean {
  return roles.some((r) => r !== "Admin" && (ROLE_PERMISSIONS[r as UserRole] ?? []).includes("project:read-country"));
}
