import { test } from "node:test";
import assert from "node:assert/strict";
import { CURRENCIES, LANGUAGE_TAGS, ONBOARDING_COUNTRIES, VALIDATION_RULES, countryDefaults, localeForCountryChange, pspIdFor } from "../src/index.js";

const TEMPLATES = [
  { country: "GB", lang: "en-GB", currency: "GBP", vat: "20", psp: "Fiserv", status: "active" as const },
  { country: "DE", lang: "de-DE", currency: "EUR", vat: "19", psp: "Worldline", status: "active" as const },
  { country: "CH", lang: "de-CH", currency: "CHF", vat: "0", psp: "CCV", status: "draft" as const },
];
const rule = (key: string) => VALIDATION_RULES.find((r) => r.key === key)!;

test("every country fills in a language, a currency and a VAT rate the rules accept", () => {
  for (const c of ONBOARDING_COUNTRIES) {
    const d = countryDefaults(c.code);
    assert.ok(LANGUAGE_TAGS.includes(d.lang as never), `${c.code}: ${d.lang} is offered`);
    assert.ok(rule("lang").check!(d.lang), `${c.code}: ${d.lang} passes the language rule`);
    assert.ok((CURRENCIES as readonly string[]).includes(d.currency), `${c.code}: ${d.currency} is offered`);
    assert.ok(d.vat === "" || rule("vat").check!(d.vat), `${c.code}: VAT ${d.vat} passes the rule`);
    assert.equal(d.lang.slice(3), c.code, `${c.code}: the language tag's region is the country`);
  }
});

test("the right language and currency for each country", () => {
  const got = Object.fromEntries(ONBOARDING_COUNTRIES.map((c) => [c.code, `${countryDefaults(c.code).lang} ${countryDefaults(c.code).currency}`]));
  assert.deepEqual(got, {
    GB: "en-GB GBP", DE: "de-DE EUR", FR: "fr-FR EUR", NL: "nl-NL EUR", CH: "de-CH CHF",
    AT: "de-AT EUR", BE: "nl-BE EUR", ES: "es-ES EUR", US: "en-US USD", CA: "en-CA CAD",
  });
});

test("a template's values win, and its PSP name becomes the form's PSP id", () => {
  assert.deepEqual(countryDefaults("ch", TEMPLATES), { lang: "de-CH", currency: "CHF", vat: "0", psp: "ccv" });
  assert.equal(pspIdFor("Fiserv"), "fiserv");
  assert.equal(pspIdFor("Fiserv / Telecash"), "fiserv");
  assert.equal(pspIdFor("unknown"), "");
});

test("choosing a country on an empty form fills everything", () => {
  assert.deepEqual(localeForCountryChange({}, "GB", TEMPLATES), { lang: "en-GB", currency: "GBP", vat: "20", psp: "fiserv" });
});

test("changing country replaces what the previous country filled in", () => {
  const afterGb = { country: "GB", lang: "en-GB", currency: "GBP", vat: "20", psp: "fiserv" };
  assert.deepEqual(localeForCountryChange(afterGb, "DE", TEMPLATES), { lang: "de-DE", currency: "EUR", vat: "19" },
    "language, currency and VAT follow; the PSP stays, its credentials may be entered already");
  assert.deepEqual(localeForCountryChange({ country: "DE", lang: "de-DE", currency: "EUR", vat: "19" }, "US", TEMPLATES),
    { lang: "en-US", currency: "USD", vat: "" }, "a country without a single VAT rate clears the old one");
});

test("but keeps what the person chose themselves", () => {
  const chosen = { country: "BE", lang: "fr-BE", currency: "EUR", vat: "21" };
  assert.deepEqual(localeForCountryChange(chosen, "NL"), {}, "fr-BE was chosen by hand; EUR and 21 % are the Netherlands' too");
  assert.deepEqual(localeForCountryChange({ country: "GB", lang: "en-US", currency: "GBP", vat: "20" }, "FR"),
    { currency: "EUR" }, "a hand-picked language stays; the filled-in currency follows; VAT 20 is France's too");
});

test("choosing the same country again changes nothing", () => {
  assert.deepEqual(localeForCountryChange({ country: "DE", lang: "de-DE", currency: "EUR", vat: "19", psp: "worldline" }, "DE", TEMPLATES), {});
});

test("a country template adds its country, language and currency to the form's lists (v1.19)", async () => {
  const { countryOptions, languageOptions, currencyOptions, countryNameOf, isCountryCode, normalizeCountry, countryTemplateSchema } = await import("../src/index.js");
  const added = [{ country: "IT", lang: "it-IT", currency: "EUR" }, { country: "SE", lang: "sv-SE", currency: "SEK" }, { country: "XX", lang: "xx", currency: "ZZZ" }];
  const codes = countryOptions(added).map((c) => c.code);
  assert.deepEqual(codes.slice(0, ONBOARDING_COUNTRIES.length), ONBOARDING_COUNTRIES.map((c) => c.code), "the built-in countries first, in their order");
  assert.deepEqual(codes.slice(ONBOARDING_COUNTRIES.length), ["IT", "SE"], "then the added ones; a made-up code never");
  assert.equal(countryOptions(TEMPLATES).length, ONBOARDING_COUNTRIES.length, "a template for a built-in country adds nothing");
  assert.equal(countryNameOf("IT"), "Italy");
  assert.equal(countryNameOf("GB"), "United Kingdom");
  assert.equal(isCountryCode("XX"), false);
  assert.equal(isCountryCode("EU"), false, "a grouping, not a country");
  assert.equal(normalizeCountry("Italy"), "IT");
  assert.ok(languageOptions(added).includes("sv-SE") && !languageOptions(added).includes("xx"));
  assert.deepEqual(currencyOptions(added).slice(-1), ["SEK"]);
  const currency = VALIDATION_RULES.find((r) => r.key === "currency")!;
  assert.equal(currency.check!("SEK"), true, "the currency rule takes any ISO 4217 code");
  assert.equal(currency.check!("EURO"), false);
  assert.equal(countryTemplateSchema.safeParse({ title: "Italy", country: "it", lang: "it-IT", currency: "eur", vat: "22" }).data?.country, "IT");
  assert.equal(countryTemplateSchema.safeParse({ title: "Italy", country: "IT", lang: "it-IT", currency: "EUR", vat: "101" }).success, false);
});
