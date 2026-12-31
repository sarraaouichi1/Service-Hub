import { z } from "zod";
import { LANGUAGE_TAG, isCountryCode, isoCurrencies } from "../locale.js";

/**
 * A country template: the locale a country fills in on the form. Since v1.19
 * it is also how a country is added to the hub (`countryOptions`), so its
 * country, language and currency must be real codes, not free text.
 */
export const countryTemplateSchema = z.object({
  title: z.string().trim().min(1, "A title is required"),
  country: z.string().trim().toUpperCase().refine(isCountryCode, "Choose a country from the list"),
  lang: z.string().trim().regex(LANGUAGE_TAG, "Use a language tag like it-IT or en-GB"),
  currency: z.string().trim().toUpperCase().refine((c) => isoCurrencies().includes(c), "Choose a currency from the list"),
  vat: z.string().trim().regex(/^(100|\d{1,2})$/, "A whole number from 0 to 100"),
  psp: z.string().default(""),
  status: z.enum(["active", "draft"]).default("draft"),
});
export type CountryTemplateInput = z.infer<typeof countryTemplateSchema>;
