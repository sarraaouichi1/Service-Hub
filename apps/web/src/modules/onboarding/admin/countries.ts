import { ONBOARDING_COUNTRIES, buildXlsx, worksByCountry, type AuthUser } from "@service-hub/shared";
import { roleLabel } from "../../../data/display";

/** Which countries an account works on (shared/scope.ts), as the admin screens show and export it. */
export interface CountryChoice { countries: string[]; allCountries: boolean }

export const countryName = (code: string) => ONBOARDING_COUNTRIES.find((c) => c.code === code)?.name ?? code;

/** "Belgium, Netherlands", "All countries", or "None". */
export function countriesText(user: Pick<AuthUser, "countries" | "allCountries">): string {
  if (user.allCountries) return "All countries";
  return user.countries?.length ? user.countries.map(countryName).join(", ") : "None";
}

/** Whether this account works by country and its countries still wait for an administrator (carried over by the upgrade). */
export const needsCountryCheck = (user: AuthUser) => worksByCountry(user.roles) && !user.countriesConfirmed;

/** Who has access to which countries, for an administrator's periodic review. */
export function exportCountryAccess(users: readonly AuthUser[]) {
  const rows = users.filter((u) => worksByCountry(u.roles)).map((u) => [
    u.name, u.email, u.roles.map(roleLabel).join(", "), u.status, countriesText(u), u.countriesConfirmed ? "Yes" : "To confirm",
  ]);
  const bytes = buildXlsx({
    name: "Country access",
    columns: [
      { header: "Name", width: 26 }, { header: "E-mail", width: 34 }, { header: "Role", width: 16 },
      { header: "Status", width: 12 }, { header: "Countries", width: 40 }, { header: "Confirmed", width: 12 },
    ],
    rows,
  });
  const blob = new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `service-hub-country-access-${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return rows.length;
}
