/**
 * Fields that depend on each other, end to end: what a product's sheet
 * requires and the form asks, what the import reads and the schema accepts,
 * and the country → locale → PSP chain. Each sheet below is laid out at the
 * coordinates of the real S&B template (checked against the templates
 * themselves; they aren't in the repository).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONNECT_SERVICES, PRODUCT_REQUIRED_FIELDS, PSP_DEFINITIONS, askedFor, combineSheetImports, createOnboardingSchemas,
  hasOnboardingSheet, pspIdFor, readOnboardingSheet,
} from "../src/index.js";
import type { OnboardingForm, ProductId, SheetImport } from "../src/index.js";

const { onboardingDraftSchema } = createOnboardingSchemas();
const errorsOf = (draft: OnboardingForm) => {
  const result = onboardingDraftSchema.safeParse(draft);
  return result.success ? {} : Object.fromEntries(result.error.issues.map((i) => [String(i.path[0]), i.message]));
};
const cells = (o: Record<string, string | number>) => new Map(Object.entries(o).map(([k, v]) => [k, String(v)]));
const sheet = (o: Record<string, string | number>, extras?: Parameters<typeof readOnboardingSheet>[1]) => {
  const r = readOnboardingSheet(cells(o), extras);
  if ("error" in r) throw new Error(r.error);
  return r;
};

// ── The three templates, filled in as a customer would ─────────────────────

const VALIDATION = {
  A1: "smart validation\nONBOARDING SHEET (Version 4.4)", A4: "Tenant shortname *", A9: "Operator ID *", A15: "cell ID *", A21: "Password * ", A26: "facility ID *",
  C4: "CentralGarage", C5: "Central Garage validation", C6: "Germany", C7: "EUR", C8: "de-DE", C9: "55555", C10: "sub@example.com",
  C11: "ops@example.com; it@example.com", C12: "no", C15: 7020, C16: "CC North", C17: "203.0.113.10", C18: 8443, C20: 4711,
  C21: "never-imported", C22: "no", C23: 799,
  A27: 1001, B27: "Garage A", C27: "Europe/Berlin", D27: "Barcode, LPN", A28: 1002, B28: "Garage B", C28: "Europe/Berlin", D28: "Mobile-ID",
};
const WEB_PAY = {
  A1: "smart web pay\nONBOARDING SHEET (Version 3.1)", A5: "City *", A8: "ID *", A9: "Name *", A28: "Cell Computer ID *", A35: "Password *", A67: "Facility ID *",
  C5: "Berlin", C8: "55555", C9: "Central Garage GmbH", C10: "Central Garage car parks", C11: "Hauptstr. 1, Berlin",
  C12: "a@example.com;b@example.com", C13: "inc@example.com", C14: "rec@example.com", C15: "+49 30 123456", C19: "https://example.com/terms",
  C20: "DE", C22: "Central PGS", C23: "Telecash", C28: 7020, C29: "Central Garage", C31: "203.0.113.10", C32: 8443, C34: 4712,
  C35: "never-imported", C36: "yes", C37: "no", C39: 801, C44: 0, C47: "German - DE", C48: "EUR", C49: 2, C50: 19, C52: "no", C54: "yes",
  C55: "no", C56: "00:15:00", C57: 5, C58: 10, C59: "yes", C60: "1.50",
  F3: "Telecash", F4: "Payment methods *", G4: "TRUE", H4: "visa", G5: "TRUE", H5: "mastercard", F11: "Key", G11: "Please add File",
  F12: "Store ID *", G12: "store-123", F13: "API password *", G13: "never-imported", F14: "Shared secret value *", G14: "never-imported",
  C67: 1001, C68: "Garage A", C69: "Hauptstr. 1", C71: 0, C72: 0,
};
const CONNECT = {
  A1: "entervo connect\nONBOARDING SHEET (Version 3.0)", A4: "Partner Name *", A9: "Operator ID *", A12: "Salutation *", A28: "cell ID *", A39: "facility ID *",
  C4: "Central Garage GmbH", C5: "Germany", C6: "Berlin", C7: "EUR", C8: 101, C9: "55555",
  B12: "Herr", B14: "Max", B15: "Muster", B18: "max@example.com", B19: "+49 30 123456", B22: "admin1", B23: "admin@example.com", B24: "Anna Admin",
  C28: 7020, C29: 9001, C30: "never-imported", D33: "Provider A",
  A40: 1001, B40: "Garage A", C40: "MSCP", A41: 3002, B41: "Garage C", C41: "Underground",
};
// The cell computer user ("Username" on the validation and web pay sheets,
// "Participant ID" on connect) is a user number on the cell computer: the
// UI user ID rule takes digits only.

/** The connect template's four YES/NO boxes, anchored as Excel left them (the last two start on one row). */
const BOXES = [{ row: 33, checked: true }, { row: 34, checked: false }, { row: 35, checked: false }, { row: 35, checked: true }];

/** What a person still types after importing: hub fields no sheet has, and the passwords. */
const typedAfterImport = (form: OnboardingForm): OnboardingForm => ({
  ...form,
  opName: form.opName || "Central Garage GmbH",
  opEmail: "info@example.com",
  cellComputers: form.cellComputers?.map((c) => ({ ...c, uiPassword: "pw12345" })),
  contractDate: "2099-01-01",
  purchaseNumber: "PO-1",
});

// ── Required by the sheet ⇔ required by the form ───────────────────────────

test("every field a product's sheet stars is required for that product, and only then", () => {
  const products = Object.keys(PRODUCT_REQUIRED_FIELDS) as ProductId[];
  for (const product of products) {
    const errors = errorsOf({ product });
    for (const { key, message } of PRODUCT_REQUIRED_FIELDS[product]!) {
      // The first product to require a key reports it; the message names a product or is generic.
      assert.ok(errors[key], `${product}: ${key} is required`);
      if (products.filter((p) => PRODUCT_REQUIRED_FIELDS[p]!.some((f) => f.key === key)).length === 1) assert.equal(errors[key], message);
    }
  }
  // Tenant shortname is the validation sheet's alone.
  assert.equal(errorsOf({ product: "entervo-connect" }).tenantShortname, undefined);
});

test("the connect provider ID is PS ITOPS's: no product requires it", () => {
  for (const product of Object.keys(PRODUCT_REQUIRED_FIELDS) as ProductId[]) {
    assert.ok(!PRODUCT_REQUIRED_FIELDS[product]!.some((f) => f.key === "providerId"), product);
    assert.equal(errorsOf({ product }).providerId, undefined, product);
  }
});

test("the language tag: the validation sheet requires it, the connect sheet has none, sheetless products keep it", () => {
  assert.equal(errorsOf({ product: "entervo-connect" }).lang, undefined);
  assert.equal(errorsOf({ product: "smart-web-pay" }).lang, undefined);
  assert.match(errorsOf({ product: "smart-validation" }).lang ?? "", /required for smart validation/);
  // Only the legacy product ids are sheetless now.
  assert.ok(!hasOnboardingSheet("econnect"));
  assert.equal(errorsOf({ product: "econnect" }).lang, "Language tag is required");
  assert.equal(errorsOf({ product: "entervo-connect,econnect" }).lang, "Language tag is required");
  assert.equal(errorsOf({ product: "entervo-connect,mobility-connect" }).lang, undefined, "mobility CONNECT has a sheet now");
  assert.equal(errorsOf({ product: "smart-validation", lang: "de-DE" }).lang, undefined);
});

test("each connect service has its toggle and provider in the schema", () => {
  const keys = Object.keys(onboardingDraftSchema.shape ?? {});
  for (const s of CONNECT_SERVICES) {
    assert.ok(keys.length === 0 || keys.includes(s.provider), s.provider);
  }
  const r = sheet(CONNECT, { checkboxes: BOXES });
  for (const s of CONNECT_SERVICES) assert.equal(typeof r.form[s.toggle], "boolean", s.toggle);
});

// ── Sheet → form → schema ──────────────────────────────────────────────────

const complete = (r: SheetImport) => errorsOf(typedAfterImport(r.form));

test("a filled smart validation sheet, plus the operator name, e-mail and password, is a complete request", () => {
  const r = sheet(VALIDATION);
  assert.deepEqual(complete(r), {});
  assert.equal(r.form.tenantShortname, "centralgarage");
  assert.equal(r.form.incidentEmail, "ops@example.com;it@example.com");
  assert.ok(!JSON.stringify(r.form).includes("never-imported"));
});

test("a filled smart web pay sheet, plus the operator e-mail, password and PSP secrets, is a complete request", () => {
  const r = sheet(WEB_PAY);
  assert.equal(r.form.psp, "fiserv");
  assert.deepEqual(r.form.pspConfig, { fields: { storeId: "store-123" }, methods: ["visa", "mastercard"] });
  assert.deepEqual([r.form.lang, r.form.country, r.form.currency, r.form.vat], ["de-DE", "DE", "EUR", "19"]);
  assert.deepEqual(complete(r), {});
  assert.ok(!JSON.stringify(r.form).includes("never-imported"));
});

test("a filled entervo connect sheet, with its ticked boxes, is a complete request without a provider ID or language", () => {
  const r = sheet(CONNECT, { checkboxes: BOXES });
  assert.deepEqual([r.form.onlineAuth, r.form.customerMedia, r.form.counting, r.form.deviceControl], [true, false, false, true]);
  assert.equal(r.form.onlineAuthProvider, undefined, "the services are YES/NO only");
  assert.equal(r.form.providerId, undefined);
  assert.equal(r.form.lang, undefined);
  assert.deepEqual(r.form.facilities?.map((f) => f.carparkType), ["MSCP", "UGCP"]);
  assert.deepEqual(complete(r), {});
  assert.ok(r.notes.some((n) => /Provider ID is assigned by PS ITOPS/.test(n.message)));
});

test("connect check boxes: a YES/NO typed in the cell wins; boxes that don't match the services aren't guessed at", () => {
  assert.equal(sheet({ ...CONNECT, B34: "yes" }, { checkboxes: BOXES }).form.customerMedia, true);
  const odd = sheet(CONNECT, { checkboxes: BOXES.slice(0, 3) });
  assert.equal(odd.form.onlineAuth, undefined);
  assert.ok(odd.notes.some((n) => n.level === "warning" && /couldn't be matched/.test(n.message)));
  assert.equal(sheet(CONNECT).form.onlineAuth, undefined, "no boxes, no guess");
});

test("all three sheets for one operator become one complete request: one cell computer, car parks merged by ID", () => {
  const { form, products, notes } = combineSheetImports([sheet(VALIDATION), sheet(WEB_PAY), sheet(CONNECT, { checkboxes: BOXES })]);
  assert.deepEqual(products, ["smart-validation", "smart-web-pay", "entervo-connect"]);
  assert.equal(form.cellComputers?.length, 1);
  const garageA = form.facilities?.find((f) => f.id === "1001");
  assert.deepEqual(garageA?.services, ["smart-validation", "smart-web-pay", "entervo-connect"]);
  assert.deepEqual(form.facilities?.map((f) => f.id), ["1001", "1002", "3002"]);
  // The sheets agree on operator ID, country and currency, so nothing is flagged for those.
  assert.ok(!notes.some((n) => /Operator ID|Country|Currency/.test(n.message) && n.level === "warning"));
  // Each car park carries only the products of the sheets it is on, and meets their requirements.
  assert.deepEqual(errorsOf(typedAfterImport(form)), {});
  // The sheets name different cell computer users; the hub keeps one and says so.
  assert.equal(form.cellComputers?.[0]?.uiUserId, "4711");
  assert.ok(notes.some((n) => n.level === "warning" && /Cell computer 7020: user "4711".*"4712"/.test(n.message)), JSON.stringify(notes));
});

// ── Country template → PSP ─────────────────────────────────────────────────

test("every PSP a country template can name maps to a PSP the form offers", () => {
  for (const psp of PSP_DEFINITIONS) {
    for (const name of psp.name.split(" / ")) assert.equal(pspIdFor(name), psp.id, name);
    assert.equal(pspIdFor(psp.id), psp.id);
  }
  assert.equal(pspIdFor("Telecash"), "fiserv");
});

// ── What the form asks: each sheet's fields, and only those ────────────────

test("the form asks only what a selected product's sheet has; products without a sheet keep the hub's fields", () => {
  const asks = (products: ProductId[], key: string) => askedFor(products, key);
  // No sheet has these hub fields.
  for (const key of ["opEmail", "techEmail", "version", "reachable", "forwarding"]) {
    assert.ok(!asks(["smart-validation", "smart-web-pay", "entervo-connect"], key), key);
    assert.ok(asks(["econnect"], key), `${key} stays for sheetless products`);
  }
  // Per sheet.
  assert.deepEqual(["smart-validation", "smart-web-pay", "entervo-connect"].map((p) => asks([p as ProductId], "cell.ip")), [true, true, false]);
  assert.deepEqual(["smart-validation", "smart-web-pay", "entervo-connect"].map((p) => asks([p as ProductId], "lang")), [true, true, false]);
  assert.deepEqual(["smart-validation", "smart-web-pay", "entervo-connect"].map((p) => asks([p as ProductId], "cell.name")), [true, false, false]);
  assert.deepEqual(["smart-validation", "smart-web-pay", "entervo-connect"].map((p) => asks([p as ProductId], "facility.city")), [false, true, false]);
  assert.ok(asks(["smart-validation", "entervo-connect"], "cell.ip"), "any selected sheet having it is enough");
  assert.ok(asks([], "opEmail"), "before a product is chosen, nothing is hidden");
});

test("every field a sheet requires is one the form asks for that product", () => {
  for (const [product, required] of Object.entries(PRODUCT_REQUIRED_FIELDS) as [ProductId, readonly { key: string }[]][]) {
    for (const { key } of required) assert.ok(askedFor([product], key), `${product}: ${key}`);
  }
});

test("hub fields no sheet has aren't required for sheet products, and are for sheetless ones", () => {
  const sheetOnly = errorsOf({ product: "smart-web-pay" });
  assert.equal(sheetOnly.opEmail, undefined);
  const sheetless = errorsOf({ product: "econnect" });
  assert.equal(sheetless.opEmail, "Operator email is required");
});

test("cell computers, as each sheet says: name and cashier device only for smart validation; the user is any name", () => {
  const cell = { key: "k", name: "", cellId: "7020", url: "", ip: "203.0.113.10", port: "8443", uiUserId: "sv-user", uiPassword: "", deviceId: "", sshPort: "", hostName: "Host" };
  const cellsError = (product: string, over = {}) => errorsOf({ product, cellComputers: [{ ...cell, ...over }] }).cellComputers;
  assert.equal(cellsError("entervo-connect"), undefined, "connect: no name, no address, a text user is fine");
  assert.equal(cellsError("smart-web-pay"), undefined, "web pay: no name or cashier device needed");
  assert.match(cellsError("smart-validation") ?? "", /cell computer name is required/);
  assert.match(cellsError("smart-validation", { name: "CC North" }) ?? "", /cashier device is required/);
  assert.equal(cellsError("smart-validation", { name: "CC North", deviceId: "799" }), undefined);
  assert.match(cellsError("smart-web-pay", { uiUserId: "sv user" }) ?? "", /No spaces/);
});

test("the password rule is the smart validation sheet's: max 9 characters, no @ or spaces — only there", () => {
  const cell = { key: "k", name: "CC", cellId: "7020", url: "", ip: "203.0.113.10", port: "8443", uiUserId: "u", uiPassword: "a-long-password@1", deviceId: "799", sshPort: "", hostName: "Host" };
  assert.equal(errorsOf({ product: "smart-web-pay", cellComputers: [cell] }).cellComputers, undefined);
  assert.equal(errorsOf({ product: "entervo-connect", cellComputers: [cell] }).cellComputers, undefined);
  assert.match(errorsOf({ product: "smart-validation", cellComputers: [cell] }).cellComputers ?? "", /Max 9 characters/);
  assert.equal(errorsOf({ product: "smart-validation", cellComputers: [{ ...cell, uiPassword: "pw12345" }] }).cellComputers, undefined);
});
