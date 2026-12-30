/**
 * The S&B onboarding sheets read into an onboarding form. Cells are given as
 * the reader produces them: address → text, formula cells as their cached value.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  combineSheetImports, countryCode, createOnboardingSchemas, excelTime, languageTag, normalizeDraft, readOnboardingSheet,
  type SheetCells, type SheetImport,
} from "../src/index.js";

const sheet = (cells: Record<string, string | number | boolean>): SheetCells =>
  new Map(Object.entries(cells).map(([k, v]) => [k, String(v)]));

const VALIDATION_LABELS = {
  A1: "smart validation\nONBOARDING SHEET (Version 4.4)", A4: "Tenant shortname *", A9: "Operator ID *",
  A15: "cell ID *", A21: "Password * ", A26: "facility ID *\n(Please insert here…)",
};
const WEB_PAY_LABELS = {
  A1: "smart web pay\nONBOARDING SHEET (Version 3.1)", A5: "City *", A8: "ID *", A9: "Name *",
  A28: "Cell Computer ID *", A35: "Password *", A67: "Facility ID *", F40: "Worldline", F41: "Payment methods *",
  F47: "Currency *", F48: "PSP ID *", F49: "API key *", F50: "Secret Api Key *", F52: "CCV",
  H41: "creditcard", H42: "bancontact", H43: "TWINT",
};
const CONNECT_LABELS = {
  A1: "entervo connect\nONBOARDING SHEET (Version 3.0)", A4: "Partner Name *", A9: "Operator ID *",
  A12: "Salutation *", A28: "cell ID *", A39: "facility ID *",
};

const read = (cells: Record<string, string | number | boolean>): SheetImport => {
  const result = readOnboardingSheet(sheet(cells));
  if ("error" in result) throw new Error(result.error);
  return result;
};

test("a sheet is recognised by its title, and its version is checked", () => {
  assert.match((readOnboardingSheet(sheet({ A1: "Budget 2026" })) as { error: string }).error, /doesn't look like an S&B onboarding sheet/);
  const old = readOnboardingSheet(sheet({ ...VALIDATION_LABELS, A1: "smart validation\nONBOARDING SHEET (Version 4.2)" })) as { error: string };
  assert.match(old.error, /version 4\.2; the import reads version 4\.4/);
});

test("a template whose rows have moved is refused rather than misread", () => {
  const moved = readOnboardingSheet(sheet({ ...VALIDATION_LABELS, A9: "Country *", A10: "Operator ID *" })) as { error: string };
  assert.match(moved.error, /"Operator ID" should be in cell A9/);
});

test("smart validation: operator, cell computer and car parks, as people type them", () => {
  const r = read({
    ...VALIDATION_LABELS, C4: "HarbourPark", C5: "Harbour Parking BV", C6: "United Kingdom", C7: "gbp", C8: "en-gb", C9: "51344",
    C10: "it@h.example", C11: "a@h.example, b@h.example", C12: "Yes",
    C15: "5131.0", C16: "CC-South", C17: "203.0.113.10", C18: "8443", C20: "1234", C21: "hunter2", C22: "x",
    A27: "4401", B27: "P1", C27: "Europe/London", D27: "Barcode, lpn", A28: "4402", B28: "P2", D28: "mobile id",
  });
  const f = r.form;
  assert.equal(f.tenantShortname, "harbourpark");
  assert.deepEqual([f.country, f.currency, f.lang, f.opId], ["GB", "GBP", "en-GB", "51344"]);
  assert.equal(f.incidentEmail, "a@h.example;b@h.example");
  assert.deepEqual([f.showLpnInReport, f.lfk], [true, true]);
  assert.deepEqual(f.cellComputers!.map((c) => [c.key, c.cellId, c.name, c.ip, c.port, c.deviceId, c.uiPassword]),
    // A blank cashier device stays blank: nobody is assumed to mean 799.
    [["cc-5131", "5131", "CC-South", "203.0.113.10", "8443", "", ""]]);
  assert.deepEqual(f.facilities!.map((x) => [x.id, x.mediaTypes, x.cellComputer, x.services]),
    [["4401", ["Barcode", "LPN"], "cc-5131", ["smart-validation"]], ["4402", ["Mobile-ID"], "cc-5131", ["smart-validation"]]]);
  assert.ok(!JSON.stringify(f).includes("hunter2"), "the password is never taken");
  assert.ok(r.notes.some((n) => n.cell === "C21" && /not imported/.test(n.message)), "and the person is told to type it");
  assert.ok(r.notes.some((n) => n.cell === "C11" && /semicolons/.test(n.message)));
  // What came in is in the form's own shape: these sections pass as they are.
  const schemas = createOnboardingSchemas(undefined, { requireDeliveryCheck: false });
  assert.deepEqual(schemas.validateStep(3, normalizeDraft(f)), {});
});

test("smart web pay: the chosen PSP's block, its ticked methods, and no secrets", () => {
  const r = read({
    ...WEB_PAY_LABELS, C5: "Rotterdam", C8: "51344", C9: "Harbour Parking BV", C12: "x@h.example ; y@h.example", C20: "NL",
    C23: "Worldline", G41: "TRUE", G42: "FALSE", G43: "TRUE", G47: "EUR", G48: "HARBOURPSP", G49: "k-123", G50: "s-456",
    C28: "7020", C29: "Harbour Parking", C31: "83.161.20.31", C32: "8443", C35: "pw", C36: "yes", C37: "No",
    C47: "English - GB", C48: "EUR", C56: "0.010416666666666666", C60: "2.5 %",
    C67: "4401", C68: "Harbour P1", C69: "Kade 1", C71: "15", D67: "4402", D68: "Harbour P2",
  });
  const f = r.form;
  assert.deepEqual([f.opName, f.city, f.country, f.lang], ["Harbour Parking BV", "Rotterdam", "NL", "en-GB"]);
  assert.equal(f.contactUsEmails, "x@h.example;y@h.example");
  assert.equal(f.psp, "worldline");
  assert.deepEqual(f.pspConfig, { fields: { currency: "EUR", pspId: "HARBOURPSP" }, methods: ["creditcard", "TWINT"] });
  assert.ok(r.notes.some((n) => /API key, Secret API key not imported/.test(n.message)));
  assert.deepEqual([f.lpr, f.barcode, f.shiftHandlingTime, f.serviceFeeType, f.serviceFee], [true, false, "00:15", "percentage", "2.5"]);
  assert.deepEqual(f.cellComputers!.map((c) => [c.name, c.hostName, c.uiPassword]), [["Harbour Parking", "Harbour Parking", ""]]);
  assert.deepEqual(f.facilities!.map((x) => [x.id, x.address, x.inpayEntry, x.services]),
    [["4401", "Kade 1", "15", ["smart-web-pay"]], ["4402", "", 0, ["smart-web-pay"]]]);
});

test("entervo connect: contact, services, car park types", () => {
  const r = read({
    ...CONNECT_LABELS, C4: "Harbour Parking BV", C5: "The Netherlands", C8: "205", C9: "51344",
    B12: "Mrs.", B14: "Anna", B15: "de Vries", B18: "anna@h.example", B33: "YES", D33: "S&B", B35: "no",
    C28: "5131", C29: "9001", C30: "pw",
    A40: "4401", B40: "P1", C40: "Multi Storey Car Park", D40: "api-key", A41: "4402", B41: "P2", C41: "Roof",
  });
  const f = r.form;
  // The services are YES/NO only: a provider name beside one is not taken.
  assert.deepEqual([f.country, f.salutation, f.contactFirstname, f.onlineAuth, f.onlineAuthProvider, f.counting], ["NL", "Ms", "Anna", true, undefined, false]);
  assert.deepEqual(f.cellComputers!.map((c) => [c.name, c.uiUserId, c.uiPassword]), [["CC-5131", "9001", ""]]);
  assert.deepEqual(f.facilities!.map((x) => x.carparkType), ["MSCP", "PA"]);
  assert.ok(r.notes.some((n) => n.cell === "C41" && n.level === "warning"), "an unknown car park type is flagged");
  assert.ok(r.notes.some((n) => /PS ITOPS/.test(n.message)), "values S&B provides are not taken");
});

test("several sheets for one operator become one draft", () => {
  const validation = read({ ...VALIDATION_LABELS, C6: "NL", C9: "51344", C22: "yes", C15: "5131", C16: "CC-South", A27: "4401", B27: "P1", D27: "LPN" });
  const webPay = read({ ...WEB_PAY_LABELS, C8: "51344", C9: "Harbour", C20: "DE", C28: "5131", C29: "Harbour host", C31: "1.2.3.4", C52: "no", C67: "4401", C68: "P1", C71: "10", D67: "4409", D68: "P9" });
  const { form, products, notes } = combineSheetImports([validation, webPay]);
  assert.deepEqual(products, ["smart-validation", "smart-web-pay"]);
  assert.equal(form.cellComputers!.length, 1, "the same cell computer, matched by its ID");
  assert.deepEqual([form.cellComputers![0]!.name, form.cellComputers![0]!.ip, form.cellComputers![0]!.hostName], ["CC-South", "1.2.3.4", "Harbour host"]);
  const p1 = form.facilities!.find((f) => f.id === "4401")!;
  assert.deepEqual([p1.services, p1.mediaTypes, p1.inpayEntry], [["smart-validation", "smart-web-pay"], ["LPN"], "10"]);
  assert.equal(form.facilities!.length, 2);
  assert.ok(notes.some((n) => n.message.startsWith('Country: "NL" and "DE"')), "a disagreement is reported");
  assert.ok(notes.some((n) => n.message.startsWith('LFK: "yes" and "no"')));
});

test("values as Excel stores them", () => {
  assert.deepEqual(["UK", "gb", "Deutschland", "Nederland", "the Netherlands", "Narnia"].map(countryCode), ["GB", "GB", "DE", "NL", "NL", ""]);
  assert.deepEqual(["en-GB", "de_de", "English - GB", "German (DE)", "Klingon - KX"].map(languageTag), ["en-GB", "de-DE", "en-GB", "de-DE", ""]);
  assert.deepEqual(["0.010416666666666666", "00:15:00", "0.5", "9:5"].map(excelTime), ["00:15", "00:15", "12:00", "9:5"]);
});
