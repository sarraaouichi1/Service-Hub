/**
 * Unit tests for the rules both sides share. These run without a server or a
 * database: the wizard and the API import exactly these functions, so testing
 * them here tests what both of them enforce.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createOnboardingSchemas, needsPaymentProvider, normalizeDraft, parseProducts,
  permissionsFor, ROLE_PERMISSIONS, VALIDATION_RULES,
} from "../src/index.js";
import type { OnboardingForm } from "../src/index.js";

const cell = (over: Record<string, string> = {}) => ({
  key: "k1", name: "CC-01", cellId: "100", url: "", ip: "10.0.0.1", port: "8443",
  uiUserId: "42", uiPassword: "", deviceId: "799", sshPort: "", hostName: "Central Garage", ...over,
});

const complete = (over: Partial<OnboardingForm> = {}): OnboardingForm => ({
  product: "smart-validation",
  opName: "Operator", opId: "55555", opEmail: "ops@example.com", country: "GB", lang: "en-GB", currency: "GBP",
  tenantShortname: "centralgarage", tenantDescription: "Central Garage validation", subtechEmail: "it@example.com",
  cellComputers: [cell()],
  facilities: [{ id: "1", name: "P1", city: "", inpayEntry: "", inpayPayment: "", cellComputer: "k1", services: ["smart-validation"], timezone: "Europe/London", mediaTypes: ["Barcode"] }],
  contractDate: "2099-01-01", purchaseNumber: "PO-1", salesApproved: true,
  ...over,
});

/** The web pay sheet's required fields, on top of `complete()`. */
const webPayExtras: Partial<OnboardingForm> = {
  city: "London", opDescription: "Central Garage car parks", contactUsEmails: "hello@example.com",
  incidentEmail: "ops@example.com", receiptEmails: "receipts@example.com", tocUrl: "https://example.com/terms",
  pgsLocationDescription: "Central Garage London", decimals: "2", inPayAfterEntry: "0", inPayAfterPayment: "0",
  serviceFeeType: "none",
};

const { onboardingDraftSchema, validateStep, fieldsForStep } = createOnboardingSchemas();
const errorsOf = (draft: OnboardingForm) => {
  const result = onboardingDraftSchema.safeParse(draft);
  if (result.success) return {};
  return Object.fromEntries(result.error.issues.map((i) => [String(i.path[0]), i.message]));
};

test("a complete Validation-only draft passes without a PSP", () => {
  assert.deepEqual(errorsOf(complete()), {});
});

test("a web pay draft needs a PSP, then that PSP's fields, then a payment method", () => {
  const webPay = complete({ ...webPayExtras, product: "smart-web-pay", facilities: [{ ...complete().facilities![0], services: ["smart-web-pay"] }] });
  assert.equal(errorsOf(webPay).psp, "Select a payment service provider");
  assert.equal(errorsOf({ ...webPay, psp: "fiserv" }).pspConfig, "Fiserv / Telecash: Store ID is required");
  assert.equal(errorsOf({ ...webPay, psp: "fiserv", pspConfig: { fields: { storeId: "S1" }, methods: [] } }).pspConfig, "Fiserv / Telecash: choose at least one payment method");
  assert.deepEqual(errorsOf({ ...webPay, psp: "fiserv", pspConfig: { fields: { storeId: "S1" }, methods: ["visa"] } }), {});
});

test("the PSP check runs alongside other errors, not after them", () => {
  const errors = errorsOf(complete({ product: "smart-web-pay", opName: "", facilities: [] }));
  assert.ok(errors.psp, "psp reported");
  assert.ok(errors.opName, "operator name reported");
});

test("only payment products need a PSP", () => {
  assert.equal(needsPaymentProvider(["smart-validation", "entervo-connect"]), false);
  assert.equal(needsPaymentProvider(["smart-validation", "smart-web-pay"]), true);
});

test("an operator can have several cell computers, each checked on its own", () => {
  const two = complete({ cellComputers: [cell(), cell({ key: "k2", name: "CC-02", cellId: "101", ip: "10.0.0.2" })] });
  assert.deepEqual(errorsOf(two), {});
  const badSecond = complete({ cellComputers: [cell(), cell({ key: "k2", name: "CC-02", cellId: "101", ip: "300.0.0.1" })] });
  assert.equal(errorsOf(badSecond).cellComputers, "CC-02 — Static public IP: Must be a valid IPv4 address");
});

test("cell computers need a name, a numeric ID and an IP, and IDs are unique", () => {
  assert.match(errorsOf(complete({ cellComputers: [] })).cellComputers, /at least one/);
  assert.match(errorsOf(complete({ cellComputers: [cell({ name: "" })] })).cellComputers, /name is required/);
  assert.match(errorsOf(complete({ cellComputers: [cell({ cellId: "" })] })).cellComputers, /Cell computer ID is required/);
  assert.match(errorsOf(complete({ cellComputers: [cell({ ip: "" })] })).cellComputers, /public IP and port, or a URL/);
  assert.match(errorsOf(complete({ cellComputers: [cell({ port: "99999" })] })).cellComputers, /Port/);
  assert.match(errorsOf(complete({ cellComputers: [cell(), cell({ key: "k2", name: "CC-02" })] })).cellComputers, /used twice/);
});

test("a facility must point at an existing cell computer and name its services", () => {
  const base = complete().facilities![0];
  assert.match(errorsOf(complete({ facilities: [{ ...base, cellComputer: "" }] })).facilities, /choose the cell computer/);
  assert.match(errorsOf(complete({ facilities: [{ ...base, cellComputer: "gone" }] })).facilities, /was removed/);
  assert.match(errorsOf(complete({ facilities: [{ ...base, services: [] }] })).facilities, /at least one service/);
  assert.match(errorsOf(complete({ facilities: [{ ...base, services: ["smart-web-pay"] }] })).facilities, /not one of the selected products/);
});

test("locale now lives on the operator step; connection details on the cell computer step", () => {
  assert.ok(fieldsForStep(1).includes("country"));
  assert.ok(fieldsForStep(1).includes("lang"));
  assert.ok(!fieldsForStep(1).includes("ip" as never));
  assert.deepEqual(fieldsForStep(2), ["cellComputers"]);
  assert.equal(validateStep(1, { opName: "x", opEmail: "a@b.co" }).country, "Country is required");
  assert.ok(fieldsForStep(4).includes("tenantShortname"), "product fields live on the product step");
});

test("an administrator switching the IP rule off stops it applying to cell computers", () => {
  const relaxed = createOnboardingSchemas({ 1: { active: false } });
  const result = relaxed.onboardingDraftSchema.safeParse(complete({ cellComputers: [cell({ ip: "not-an-ip" })] }));
  assert.equal(result.success, true);
});

test("a legacy single-cell draft is converted, and conversion is idempotent", () => {
  const legacy = {
    product: "smart-web-pay,smart-validation", ip: "1.2.3.4", port: "8443", cellId: "9", domain: "cc.example.com",
    facilities: [{ id: "1", name: "P", city: "", inpayEntry: 0, inpayPayment: 0 }],
  } as OnboardingForm;
  const once = normalizeDraft(legacy);
  assert.equal(once.cellComputers?.length, 1);
  assert.equal(once.cellComputers?.[0].url, "cc.example.com");
  assert.equal((once as Record<string, unknown>).ip, undefined);
  assert.equal(once.facilities?.[0].cellComputer, once.cellComputers?.[0].key);
  assert.deepEqual(once.facilities?.[0].services, ["smart-web-pay", "smart-validation"]);
  assert.deepEqual(normalizeDraft(once), once);
});

test("a new-shape draft is left alone", () => {
  const draft = complete();
  assert.deepEqual(normalizeDraft(draft), draft);
  assert.deepEqual(normalizeDraft(null), {});
});

test("product parsing tolerates blanks and spaces", () => {
  assert.deepEqual(parseProducts(" smart-web-pay, ,smart-validation "), ["smart-web-pay", "smart-validation"]);
  assert.deepEqual(parseProducts(undefined), []);
});

test("customers can submit onboarding but not approve, deploy or read every project", () => {
  const customer = permissionsFor(["Customer"]);
  for (const p of ["project:create", "project:update", "project:submit"] as const) assert.ok(customer.includes(p), p);
  for (const p of ["payment:confirm", "project:deploy", "project:approve", "project:read-any", "user:read"] as const) {
    assert.ok(!customer.includes(p), p);
  }
  assert.ok(!ROLE_PERMISSIONS.Partner.includes("project:read-any"));
  assert.ok(ROLE_PERMISSIONS.Sales.includes("project:read-any"));
});

test("the delivery check is required only of roles that do it", () => {
  const noCheck = complete({ salesApproved: false, contractDate: "" });
  assert.ok(errorsOf(noCheck).contractDate, "the contract date is required by default");
  assert.equal(errorsOf(noCheck).salesApproved, undefined, "the submitter no longer ticks Sales' approval: Sales confirms after submission");
  const relaxed = createOnboardingSchemas(undefined, { requireDeliveryCheck: false });
  const result = relaxed.onboardingDraftSchema.safeParse(noCheck);
  assert.equal(result.success, true);
  const expired = relaxed.onboardingDraftSchema.safeParse(complete({ salesApproved: false, contractDate: "2001-01-01" }));
  assert.equal(expired.success, false, "a given contract date is still checked");
});

test("the requester gives the purchase number; the sales order number stays the ISA team's", () => {
  assert.equal(errorsOf(complete({ purchaseNumber: "" })).purchaseNumber, "Enter the purchase number");
  assert.equal(errorsOf(complete({ purchaseNumber: "PO 2026/0142-A" })).purchaseNumber, undefined);
  assert.ok(errorsOf(complete({ purchaseNumber: "PO#1" })).purchaseNumber, "only letters, digits, spaces, - . and /");
  assert.equal(errorsOf(complete({ salesOrderNumber: "" })).salesOrderNumber, undefined, "the requester is never asked for the sales order number");
  const relaxed = createOnboardingSchemas(undefined, { requireDeliveryCheck: false });
  assert.equal(relaxed.onboardingDraftSchema.safeParse(complete({ purchaseNumber: "" })).success, true, "customers don't fill in the Delivery Check");
});

test("DevOps deploys but files no requests; only staff who do the delivery check have it", () => {
  const devops = permissionsFor(["DevOps"]);
  assert.ok(devops.includes("project:deploy"));
  for (const p of ["project:create", "project:update", "project:submit", "installation:change"] as const) assert.ok(!devops.includes(p), p);
  assert.ok(!devops.includes("project:delivery-check"));
  assert.ok(!permissionsFor(["Customer"]).includes("project:delivery-check"));
  assert.ok(permissionsFor(["Requester"]).includes("project:delivery-check"));
});

test("a PSP field registered but never filled in doesn't block submission", () => {
  // As the form holds a reopened draft: optional Fiserv fields hidden in simple
  // mode are present as undefined.
  const webPay = complete({ ...webPayExtras, product: "smart-web-pay", facilities: [{ ...complete().facilities![0], services: ["smart-web-pay"] }] });
  const fields = { storeId: "S1", privateKeyApiPassword: undefined, keyFile: undefined } as unknown as Record<string, string>;
  assert.deepEqual(errorsOf({ ...webPay, psp: "fiserv", pspConfig: { fields, methods: ["visa"] } }), {});
});

test("warning rules never block, and are reported per cell computer", () => {
  const schemas = createOnboardingSchemas();
  const draft = complete({ cellComputers: [cell({ name: "North", port: "9443" }), cell({ key: "k2", name: "South", cellId: "101", port: "8410" })] } as Partial<OnboardingForm>);
  assert.equal(schemas.isDraftComplete(draft), true, "a port outside the preferred range still submits");
  assert.deepEqual(schemas.draftWarnings(draft).map((w) => [w.ruleId, w.field]), [[7, "North — Smart Validation Port"]]);
});

test("an administrator's toggles decide what warns and what blocks", () => {
  const draft = complete({ cellComputers: [cell({ port: "9443" })] } as Partial<OnboardingForm>);
  assert.deepEqual(createOnboardingSchemas({ 7: { active: false } }).draftWarnings(draft), [], "switched off: silent");
  const strict = createOnboardingSchemas({ 7: { severity: "error" } });
  assert.deepEqual(strict.draftWarnings(draft), [], "raised to an error: no longer a warning…");
  assert.equal(strict.isDraftComplete(draft), false, "…but blocking");
  const lenient = createOnboardingSchemas({ 1: { severity: "warning" } });
  const badIp = complete({ cellComputers: [cell({ ip: "999.1.1.1", port: "8410" })] } as Partial<OnboardingForm>);
  assert.equal(lenient.isDraftComplete(badIp), true, "an error lowered to a warning stops blocking…");
  assert.equal(lenient.draftWarnings(badIp).some((w) => w.ruleId === 1), true, "…and is reported instead");
});

test("phone numbers are checked: digits with an optional +, never letters", () => {
  const phone = VALIDATION_RULES.find((r) => r.key === "contactPhone")!;
  for (const ok of ["+49 2166 454 0", "+31 (10) 123-4567", "0044 1634.833.988", "123456"]) assert.equal(phone.check!(ok), true, ok);
  for (const bad of ["abcdef", "+49 2166 CALL", "12345", "+1234567890123456", "++49 123456"]) assert.equal(phone.check!(bad), false, bad);
  assert.deepEqual(["phone", "contactPhone", "adminPhone"].map((k) => VALIDATION_RULES.some((r) => r.key === k)), [true, true, true]);
  assert.ok(errorsOf(complete({ phone: "call me" } as Partial<OnboardingForm>)).phone, "the operator's phone is checked too");
});

test("a step is complete only when no check across steps points at it", () => {
  const { isStepComplete } = createOnboardingSchemas();
  // Products chosen, nothing else: Facilities and Product settings have no
  // required field of their own, but "Add at least one facility" and the PSP
  // are checked across steps, so they are not complete.
  const untouched: OnboardingForm = { product: "smart-web-pay" };
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((step) => isStepComplete(step, untouched)), [true, false, false, false, false, false]);
  const done = complete();
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((step) => isStepComplete(step, done)), [true, true, true, true, true, true]);
});
