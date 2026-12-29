/**
 * smart select, smart tenant and mobility CONNECT: every row of their sheets
 * has a place in the form, the product sheets' "*mandatory" is enforced, and
 * all three bring entervo connect with them.
 *
 * The row lists below are the sheets' own labels ("smart select - english.xlsx",
 * "smart tenant - project name.xlsx", "mobility CONNECT.xlsx"), each with the
 * form key that holds it. A new sheet row without a key fails here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CAR_PARK_FIELDS, SELECT_PRODUCT_GUIDES, SELECT_PRODUCT_TYPES, SHEET_FIELDS, assembleConfiguration, askedFor, createOnboardingSchemas, describeChanges,
  facilityAsks, fieldLabel, hasOnboardingSheet, needsConnect, normalizeDraft, selectFieldShown, selectProductNumbers, splitConfiguration, withConnect,
} from "../src/index.js";
import type { OnboardingForm, ProductId } from "../src/index.js";

const { onboardingDraftSchema } = createOnboardingSchemas();
const errorsOf = (draft: OnboardingForm) => {
  const result = onboardingDraftSchema.safeParse(draft);
  const out: Record<string, string> = {};
  if (!result.success) for (const i of result.error.issues) out[String(i.path[0])] ??= i.message;
  return out;
};

/** "S&B" marks a row the sheet says S&B fills in (LocationID): not asked, like the other sheets' ITOPS rows. */
const SELECT_ROWS: Record<string, string> = {
  "URL": "portalUrl", "Project name": "projectName", "Sender Mail Address & Domain": "senderEmail+senderDomain",
  "Company logo": "selectLogo", "Template for color/ font": "brandColors", "Terms and conditions": "selectTerms",
  "Privacy policy": "selectPrivacy", "Payment provider": "selectPsp", "Payment Type (default)": "paymentType",
  "Activate function? (main area / side area)": "mainAreaConcept",
  "Name": "opName", "Street": "address", "Postal code": "zipCode", "City": "city", "Country": "country",
  "VAT number": "taxId", "Executive directors": "executiveDirectors", "Local court": "localCourt",
  "car park: Name": "facility.name", "car park: Street": "facility.address", "car park: Postal code": "facility.postalCode",
  "car park: City": "facility.city", "car park: Currency": "facility.currency", "car park: Parking spaces (total)": "facility.spaces",
  "car park: VAT rate": "facility.vatRate", "car park: Opened 24/7?": "facility.open247",
  "car park: Other opening hours": "facility.openingHours", "car park: which media should be used?": "facility.media",
  "car park: LocationID": "S&B",
  "Automatic Check-Out": "autoCheckout", "Minimum parking duration": "minParkingDuration", "Check interval": "checkInterval",
  "Parking duration applied": "overstayDuration", "Boost Function": "boostFunction", "Product-Webshop": "productWebshop",
  "Automatic Deactivation of the Medium": "autoDeactivation",
};
const TENANT_ROWS: Record<string, string> = {
  "URL": "stUrl", "Project name": "stProjectName", "Sender Mail Address & Domain": "stSenderEmail+stSenderDomain",
  "Logo": "stLogo", "Template for color/ font": "stBranding", "email address of users who receive an operator account": "stOperatorEmails",
  "contact person for marketing": "stMarketingContact",
  "Name": "facility.name", "Street": "facility.address", "Postal code": "facility.postalCode", "City": "facility.city",
  "Currency": "facility.currency", "Parking spaces (total)": "facility.spaces", "VAT rate": "facility.vatRate",
  "Opened 24/7?": "facility.open247", "Other opening hours": "facility.openingHours",
  "QR code reader available as fallback medium?": "facility.qrFallback", "LocationID": "S&B",
  "automatic closing": "stAutoClose", "Minimum parking duration": "stCloseMinDuration", "Check interval": "stCloseInterval",
  "Parking duration used for closing": "stCloseDuration", "Boost function": "stBoost",
};
const MOBILITY_ROWS: Record<string, string> = {
  "Type": "facility.carparkType", "Height limit": "facility.heightLimit", "Number of parking lots": "facility.spaces",
  "S&B Location ID": "S&B", "Electric charging stations": "facility.chargingStations", "Cost center": "facility.costCenter",
  "Number of entry lanes": "facility.entryLanes", "Number of exit lanes": "facility.exitLanes",
  "Open 24/7 ?": "facility.open247", "Monday–Sunday from–to": "facility.hours",
  "Name of the car park": "facility.name", "Address": "facility.address", "Zip code": "facility.postalCode",
  "City": "facility.city", "Latitude, Longitude": "facility.geo",
  "Operator: Name": "opName", "Operator: Address": "address", "Operator: Tax ID": "taxId", "Operator: E-Mail": "opEmail",
  "Daily maximum": "facility.dailyMax", "Access outside opening hours": "facility.accessOutsideHours", "Mobility Provider": "mobilityProvider",
};

/** Asked for every request whatever the product (named, numbered, on a cell computer). */
const ALWAYS = new Set(["opName", "facility.name"]);

for (const [product, rows] of [["smart-select", SELECT_ROWS], ["smart-tenant", TENANT_ROWS], ["mobility-connect", MOBILITY_ROWS]] as const) {
  test(`${product}: every sheet row has a field the form asks for that product`, () => {
    assert.ok(hasOnboardingSheet(product));
    for (const [label, keys] of Object.entries(rows)) {
      if (keys === "S&B") continue;
      for (const key of keys.split("+")) {
        assert.ok(ALWAYS.has(key) || (SHEET_FIELDS[product] ?? []).includes(key), `${product} "${label}" → ${key}`);
      }
    }
    // …and nothing in the list the sheet doesn't have.
    const mapped = new Set(Object.values(rows).flatMap((k) => k.split("+")));
    for (const key of SHEET_FIELDS[product] ?? []) assert.ok(mapped.has(key), `${product}: ${key} is on no sheet row`);
  });
}

test("every car park key a sheet lists is a field the car park form can draw", () => {
  const drawable = new Set([...CAR_PARK_FIELDS.map((f) => `facility.${f.key}`), "facility.hours", "facility.carparkType", "facility.name"]);
  for (const product of ["smart-select", "smart-tenant", "mobility-connect"] as ProductId[]) {
    for (const key of (SHEET_FIELDS[product] ?? []).filter((k) => k.startsWith("facility."))) assert.ok(drawable.has(key), `${product}: ${key}`);
  }
  assert.ok(facilityAsks(["mobility-connect"], "hours") && !facilityAsks(["smart-select"], "hours"));
  assert.ok(facilityAsks(["smart-tenant"], "qrFallback") && !facilityAsks(["smart-select"], "qrFallback"));
});

test("the hub's own fields aren't asked of these products any more", () => {
  for (const product of ["smart-select", "smart-tenant", "mobility-connect"] as ProductId[]) {
    for (const key of ["techEmail", "version", "lang", "reachable"]) assert.ok(!askedFor([product, "entervo-connect"], key), `${product}: ${key}`);
  }
  assert.ok(askedFor(["mobility-connect"], "opEmail"), "the mobility invoice address has an e-mail");
  assert.ok(!askedFor(["smart-tenant", "entervo-connect"], "opEmail"));
});

// ── entervo connect comes along ─────────────────────────────────────────────

test("smart select, smart tenant and mobility CONNECT bring entervo connect", () => {
  assert.deepEqual(withConnect(["smart-select"]), ["smart-select", "entervo-connect"]);
  assert.deepEqual(withConnect(["smart-web-pay", "smart-tenant"]), ["smart-web-pay", "smart-tenant", "entervo-connect"]);
  assert.deepEqual(withConnect(["entervo-connect", "mobility-connect"]), ["entervo-connect", "mobility-connect"], "not twice");
  assert.deepEqual(withConnect(["smart-web-pay"]), ["smart-web-pay"], "others don't");
  assert.deepEqual(needsConnect(["smart-select", "mobility-connect"]), ["smart-select", "mobility-connect"]);
  assert.match(errorsOf({ product: "smart-select" }).product ?? "", /entervo connect must be selected with smart-select/);
  assert.equal(errorsOf({ product: "smart-select,entervo-connect" }).product, undefined);
});

// ── smart select's product sheets ───────────────────────────────────────────

const facilities = [{ id: "1001", name: "Musterpark", city: "", inpayEntry: "", inpayPayment: "", cellComputer: "k", services: ["smart-select", "entervo-connect"] as ProductId[] }];
const base: OnboardingForm = { product: "smart-select,entervo-connect", facilities };

test("an unused product column asks nothing; a started one needs its description, name, fees and car parks", () => {
  assert.equal(Object.keys(errorsOf(base)).filter((k) => k.startsWith("sp_")).length, 0);
  const started = errorsOf({ ...base, sp_contract_1_name: "Season parker A" });
  assert.match(started.sp_contract_1_oneTimeFee ?? "", /Contract parker 1 — One-time fee is required/);
  assert.match(started.sp_contract_1_carParks ?? "", /required/);
  assert.match(started.sp_contract_1_description ?? "", /Contract parker 1 — Description of the product is required/);
  assert.equal(started.sp_contract_1_minTerm, undefined, "the description may answer it");
  assert.equal(started.sp_contract_1_noticePeriod, undefined);
  assert.equal(started.sp_contract_1_maxBookings, undefined);
  const complete = errorsOf({
    ...base, sp_contract_1_name: "Season parker A", sp_contract_1_oneTimeFee: "0", sp_contract_1_recurringFee: "50",
    sp_contract_1_carParks: "1001", sp_contract_1_description: "A monthly subscription for our employees.",
  });
  assert.equal(Object.keys(complete).filter((k) => k.startsWith("sp_")).length, 0);
});

test("each type follows its own sheet: prepaid has no car parks, the key figures beyond the price are optional", () => {
  const prepaid = errorsOf({ ...base, sp_prepaid_2_name: "10 for 15" });
  assert.ok(prepaid.sp_prepaid_2_price && prepaid.sp_prepaid_2_description);
  assert.ok(!prepaid.sp_prepaid_2_credit && !prepaid.sp_prepaid_2_minBalance);
  assert.ok(!("sp_prepaid_2_carParks" in prepaid));
  assert.ok(!SELECT_PRODUCT_TYPES.find((t) => t.id === "prepaid")!.fields.some((f) => f.key === "carParks"));
  const bundle = errorsOf({ ...base, sp_slotBundle_1_name: "5 visits" });
  assert.ok(bundle.sp_slotBundle_1_oneTimeFee && bundle.sp_slotBundle_1_description);
  assert.ok(!bundle.sp_slotBundle_1_slots && !bundle.sp_slotBundle_1_slotDuration);
  assert.equal(bundle.sp_slotBundle_1_validity, undefined);
});

test("every product type has its guiding questions and an example", () => {
  for (const type of SELECT_PRODUCT_TYPES) {
    const guide = SELECT_PRODUCT_GUIDES[type.id];
    assert.ok(guide.questions.length >= 8 && guide.questions[0] === "Product name?", type.id);
    assert.ok(guide.example.title && guide.example.text.startsWith("We would like to offer"), type.id);
  }
});

test("product values meet the registry's rules, and their car parks must be in the request", () => {
  const e = errorsOf({ ...base, sp_timeCard_1_name: "Week pass", sp_timeCard_1_oneTimeFee: "fifty", sp_timeCard_1_carParks: "1001,9999" });
  assert.ok(e.sp_timeCard_1_oneTimeFee && !/required/.test(e.sp_timeCard_1_oneTimeFee));
  assert.match(e.sp_timeCard_1_carParks ?? "", /car park 9999 is no longer in the request/);
});

test("car park figures meet the registry's rules", () => {
  const bad = errorsOf({ ...base, facilities: [{ ...facilities[0], heightLimit: "high" }] });
  assert.match(bad.facilities ?? "", /Facility 1 — Height limit \(m\)/);
  const good = errorsOf({ ...base, facilities: [{ ...facilities[0], heightLimit: "2.10", spaces: "450", dailyMax: "18.00" }] });
  assert.ok(!/Height|spaces|Daily/.test(good.facilities ?? ""));
});

// ── requests made before the sheets were followed ───────────────────────────

test("an older request's single sample products become product one, and its garage figures move onto its car parks", () => {
  const old = normalizeDraft({
    product: "mobility-connect,smart-select", facilities, contractProductName: "Season A", contractOneTimeFee: "0",
    prepaidProductName: "10 for 15", heightLimit: "2.10", parkingLots: "450", latitude: "50.9", longitude: "6.9", open247: true,
  } as OnboardingForm) as Record<string, unknown>;
  assert.equal(old.sp_contract_1_name, "Season A");
  assert.equal(old.sp_contract_1_oneTimeFee, "0");
  assert.equal(old.sp_prepaid_1_name, "10 for 15");
  assert.ok(!("contractProductName" in old) && !("heightLimit" in old) && !("open247" in old));
  const f = (old.facilities as Record<string, string>[])[0];
  assert.deepEqual([f.heightLimit, f.spaces, f.geo, f.open247], ["2.10", "450", "50.9, 6.9", "Yes"]);
  assert.deepEqual(normalizeDraft(old as OnboardingForm), old, "idempotent");
});

test("the car park rows and products survive the installation round trip, and a change names them", () => {
  const form: OnboardingForm = {
    ...base, cellComputers: [], sp_contract_1_name: "Season A",
    facilities: [{ ...facilities[0], postalCode: "50667", spaces: "450", open247: "No", hoursMonFrom: "07:00", hoursMonTo: "22:00" }],
  };
  assert.deepEqual(assembleConfiguration(splitConfiguration(form)), normalizeDraft(form));
  const changed = describeChanges(form, { ...form, facilities: [{ ...form.facilities![0], spaces: "480" }] });
  assert.ok(changed.lines.includes("Car park Musterpark: spaces 450 → 480"), changed.lines.join("; "));
});

test("pooling is offered for contract parker and time card products only", () => {
  const withPooling = SELECT_PRODUCT_TYPES.filter((t) => t.fields.some((f) => f.key === "pooling")).map((t) => t.id);
  assert.deepEqual(withPooling, ["contract", "timeCard"]);
  const policy = SELECT_PRODUCT_TYPES[0].fields.find((f) => f.key === "pooling")!;
  assert.deepEqual(policy.options, ["Hard pooling", "Soft pooling", "No pooling"]);
});

test("max media per parking space is asked, and checked, only with hard or soft pooling", () => {
  const product = { ...base, sp_timeCard_1_name: "Week pass", sp_timeCard_1_oneTimeFee: "50", sp_timeCard_1_carParks: "1001", sp_timeCard_1_description: "A week." };
  const media = SELECT_PRODUCT_TYPES.find((t) => t.id === "timeCard")!.fields.find((f) => f.key === "maxMedia")!;
  assert.ok(!selectFieldShown({ ...product, sp_timeCard_1_pooling: "No pooling" }, "timeCard", 1, media));
  assert.ok(selectFieldShown({ ...product, sp_timeCard_1_pooling: "Soft pooling" }, "timeCard", 1, media));
  assert.match(errorsOf({ ...product, sp_timeCard_1_pooling: "Hard pooling", sp_timeCard_1_maxMedia: "0" }).sp_timeCard_1_maxMedia ?? "", /at least 1/);
  assert.equal(errorsOf({ ...product, sp_timeCard_1_pooling: "Hard pooling", sp_timeCard_1_maxMedia: "3" }).sp_timeCard_1_maxMedia, undefined);
  assert.equal(errorsOf({ ...product, sp_timeCard_1_pooling: "No pooling", sp_timeCard_1_maxMedia: "0" }).sp_timeCard_1_maxMedia, undefined, "a hidden value left from before blocks nothing");
  assert.equal(errorsOf({ ...product, sp_timeCard_1_pooling: "Hard pooling" }).sp_timeCard_1_maxMedia, undefined, "optional: the description may answer it");
});

test("a type may have more products than the sheet's three columns, each checked like the first", () => {
  const fifth = errorsOf({ ...base, sp_contract_5_name: "Night parker" } as OnboardingForm);
  assert.match(fifth.sp_contract_5_oneTimeFee ?? "", /Contract parker 5 — One-time fee is required/);
  assert.match(fifth.sp_contract_5_description ?? "", /required/);
  const done = errorsOf({
    ...base, sp_contract_5_name: "Night parker", sp_contract_5_oneTimeFee: "0", sp_contract_5_recurringFee: "30",
    sp_contract_5_carParks: "1001", sp_contract_5_description: "Evenings and weekends only.",
  } as OnboardingForm);
  assert.equal(Object.keys(done).filter((k) => k.startsWith("sp_")).length, 0);
  assert.deepEqual(selectProductNumbers({ sp_contract_1_name: "A", sp_contract_12_name: "L", sp_contract_7_name: " " }, "contract"), [1, 12]);
  assert.equal(fieldLabel("sp_contract_12_name"), "Contract parker 12 — Name of the product");
});

test("a fourth product survives the installation round trip", () => {
  const form = { ...base, cellComputers: [], sp_timeCard_4_name: "Week card" } as OnboardingForm;
  assert.deepEqual(assembleConfiguration(splitConfiguration(form)), normalizeDraft(form));
});

test("a fourth product's fields belong to the step that holds the products", () => {
  const { fieldsForStep } = createOnboardingSchemas();
  const step = [0, 1, 2, 3, 4, 5].find((s) => fieldsForStep(s).includes("sp_contract_1_name" as never))!;
  assert.ok(fieldsForStep(step, { ...base, sp_contract_4_name: "D" } as OnboardingForm).includes("sp_contract_4_name" as never));
  assert.ok(!fieldsForStep(0, { ...base, sp_contract_4_name: "D" } as OnboardingForm).includes("sp_contract_4_name" as never) || step === 0);
});
