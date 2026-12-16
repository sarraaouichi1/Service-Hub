/**
 * The mapping between an onboarding configuration and the installation tables,
 * and the plain-words description of a change request.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { assembleConfiguration, carryOverDraft, describeChanges, normalizeDraft, splitConfiguration } from "../src/index.js";
import type { OnboardingForm } from "../src/index.js";

const medway: OnboardingForm = {
  product: "smart-web-pay,entervo-connect",
  opName: "Medway Hospital", opId: "49666", opEmail: "parking@medway.example", phone: "+44 1634 830000",
  address: "Windmill Road, Gillingham", city: "Gillingham", siteName: "Main site",
  lang: "en-GB", country: "GB", currency: "GBP", decimals: "2", vat: "20", version: "V3R0M4",
  lpr: true, barcode: false, tariff: "0", serviceFeeType: "none", pm_visa: true,
  psp: "fiserv", pspMid: "MID1", pspKey: "k-secret",
  pspConfig: { fields: { storeId: "FIS-1", sharedSecret: "shh" }, methods: ["visa", "applepay"] },
  cellComputers: [
    { key: "cc-1", name: "CC-North", cellId: "4438", url: "", ip: "195.171.142.1", port: "8443", uiUserId: "98", uiPassword: "pw", deviceId: "750", sshPort: "" },
  ],
  facilities: [{ id: "4439", name: "Car Park D", city: "Gillingham", inpayEntry: 30, inpayPayment: 30, cellComputer: "cc-1", services: ["smart-web-pay"] }],
  // Belong to the request, not the installation:
  salesApproved: true, contractDate: "2027-12-31", purchaseNumber: "PO-1", salesOrderNumber: "4500000001",
};

test("a configuration splits into customer, installation, products, cells, car parks and settings", () => {
  const s = splitConfiguration(medway);
  assert.deepEqual(s.customer, { name: "Medway Hospital", operatorId: "49666", email: "parking@medway.example", techEmail: "", phone: "+44 1634 830000", address: "Windmill Road, Gillingham" });
  assert.equal(s.installation.name, "Main site");
  assert.equal(s.installation.country, "GB");
  assert.equal(s.installation.pspProvider, "fiserv");
  assert.deepEqual(s.products, ["smart-web-pay", "entervo-connect"]);
  assert.equal(s.cellComputers[0]!.ip, "195.171.142.1");
  assert.equal(s.facilities[0]!.cellComputer, "cc-1");
  assert.equal(s.settings.lpr, true);
  assert.equal(s.settings.barcode, false);
  assert.equal(s.settings.pm_visa, true);
  assert.equal(s.settings.city, "Gillingham");
  assert.deepEqual(s.psp.legacy, { pspMid: "MID1", pspKey: "k-secret" });
});

test("request-only fields stay with the request", () => {
  const s = splitConfiguration(medway);
  for (const key of ["salesApproved", "contractDate", "purchaseNumber", "salesOrderNumber"]) assert.equal(key in s.settings, false, key);
});

test("assembling gives the same configuration back (less the request-only fields)", () => {
  const back = assembleConfiguration(splitConfiguration(medway));
  const { salesApproved: _a, contractDate: _b, purchaseNumber: _p, salesOrderNumber: _c, ...expected } = normalizeDraft(medway);
  void _a; void _b; void _c;
  assert.deepEqual(back, expected);
});

test("the round trip holds for every field a form can carry", () => {
  // Every key the demo configuration and an extra product sheet use, including Connect and Select fields.
  const wide: OnboardingForm = {
    ...medway, providerId: "P1", carparkType: "MSCP", parkingLots: "420", latitude: "51.38", tenantShortname: "medway",
    mediatypes: "barcode", portalUrl: "https://p.example", contractMaxBookings: "5", deviceControl: true, open247: false,
  };
  const { salesApproved: _a, contractDate: _b, purchaseNumber: _p, salesOrderNumber: _c, ...expected } = normalizeDraft(wide);
  void _a; void _b; void _c;
  assert.deepEqual(assembleConfiguration(splitConfiguration(wide)), expected);
});

test("without a site name, the installation is named after the operator — and no site name is invented", () => {
  const { siteName: _s, ...noSite } = medway;
  void _s;
  const s = splitConfiguration(noSite);
  assert.equal(s.installation.name, "Medway Hospital");
  assert.equal("siteName" in assembleConfiguration(s), false);
});

test("a legacy single-cell draft is folded into the cell computer list first", () => {
  const legacy = { opName: "Old", product: "smart-web-pay", ip: "10.0.0.1", port: "8443", cellId: "1", cellName: "CC" } as OnboardingForm;
  const s = splitConfiguration(legacy);
  assert.equal(s.cellComputers.length, 1);
  assert.equal(s.cellComputers[0]!.ip, "10.0.0.1");
  assert.equal("ip" in s.settings, false);
});

test("describing a change: an IP address is a technical change", () => {
  const after = { ...medway, cellComputers: [{ ...medway.cellComputers![0]!, ip: "195.171.142.9" }] };
  const d = describeChanges(medway, after);
  assert.deepEqual(d.lines, ["Cell computer CC-North: ip 195.171.142.1 → 195.171.142.9"]);
  assert.equal(d.commercial, false);
});

test("describing a change: a new product or car park is commercial", () => {
  const names: Record<string, string> = { "smart-validation": "smart validation" };
  const product = describeChanges(medway, { ...medway, product: `${medway.product},smart-validation` }, (id) => names[id] ?? id);
  assert.deepEqual(product.lines, ["Adds product smart validation"]);
  assert.deepEqual(product.addsProducts, ["smart-validation"]);
  assert.equal(product.commercial, true);

  const carPark = describeChanges(medway, { ...medway, facilities: [...medway.facilities!, { id: "5000", name: "Car Park E", city: "Gillingham", inpayEntry: 30, inpayPayment: 30 }] });
  assert.deepEqual(carPark.lines, ["Adds car park Car Park E"]);
  assert.equal(carPark.commercial, true);
});

test("describing a change: a new cell computer, removed ones and ordinary fields", () => {
  const after: OnboardingForm = {
    ...medway,
    phone: "+44 1634 999999",
    lpr: false,
    cellComputers: [{ key: "cc-2", name: "CC-South", cellId: "4442", url: "", ip: "195.171.142.2", port: "8443", uiUserId: "99", uiPassword: "x", deviceId: "751", sshPort: "" }],
  };
  const d = describeChanges(medway, after);
  assert.deepEqual(d.lines, [
    "Adds cell computer CC-South (195.171.142.2:8443)",
    "Removes cell computer CC-North",
    "lpr: on → off",
    "phone: +44 1634 830000 → +44 1634 999999",
  ]);
  assert.equal(d.commercial, false);
});

test("credentials are never spelled out, only that they changed", () => {
  const after = {
    ...medway, pspKey: "new-key",
    cellComputers: [{ ...medway.cellComputers![0]!, uiPassword: "new-pw" }],
    pspConfig: { ...medway.pspConfig!, fields: { ...medway.pspConfig!.fields, sharedSecret: "new-shh" } },
  };
  const lines = describeChanges({ ...medway, cellComputers: [{ ...medway.cellComputers![0]!, uiPassword: "" }] }, after).lines.join("\n");
  assert.match(lines, /CC-North: new password/);
  assert.match(lines, /API key changed/);
  assert.match(lines, /sharedSecret changed/);
  for (const secret of ["new-key", "new-pw", "new-shh"]) assert.equal(lines.includes(secret), false, secret);
});

test("an unchanged configuration has nothing to describe", () => {
  assert.deepEqual(describeChanges(medway, structuredClone(medway)).lines, []);
});

test("a draft for a live operator carries over what it adds, and overwrites nothing", () => {
  const live = normalizeDraft({
    product: "smart-web-pay", opName: "Gemeente Amsterdam", opId: "51207", phone: "",
    cellComputers: [{ key: "a", name: "CC-01", cellId: "100", url: "", ip: "1.1.1.1", port: "8443", uiUserId: "1", uiPassword: "", deviceId: "799", sshPort: "" }],
    facilities: [{ id: "10", name: "Zuid", city: "", inpayEntry: 0, inpayPayment: 0, cellComputer: "a" }],
  });
  const draft = normalizeDraft({
    product: "smart-web-pay,entervo-connect", opName: "Amsterdam RAI", opId: "51207", phone: "+31 20 000",
    cellComputers: [
      { key: "a", name: "CC-01 again", cellId: "100", url: "", ip: "9.9.9.9", port: "", uiUserId: "", uiPassword: "", deviceId: "", sshPort: "" },
      { key: "b", name: "CC-RAI", cellId: "200", url: "", ip: "2.2.2.2", port: "8443", uiUserId: "2", uiPassword: "", deviceId: "799", sshPort: "" },
    ],
    facilities: [
      { id: "10", name: "Zuid duplicate", city: "", inpayEntry: 0, inpayPayment: 0, cellComputer: "a" },
      { id: "20", name: "RAI P1", city: "", inpayEntry: 0, inpayPayment: 0, cellComputer: "b" },
    ],
  });
  const { configuration: c, added } = carryOverDraft(live, draft);
  assert.equal(c.product, "smart-web-pay,entervo-connect");
  assert.equal(c.opName, "Gemeente Amsterdam", "the name on record stays");
  assert.equal(c.phone, "+31 20 000", "a blank on record is filled");
  assert.deepEqual(c.cellComputers!.map((x) => [x.name, x.ip]), [["CC-01", "1.1.1.1"], ["CC-RAI", "2.2.2.2"]]);
  assert.deepEqual(c.facilities!.map((f) => [f.name, f.cellComputer]), [["Zuid", "a"], ["RAI P1", "b"]]);
  assert.deepEqual(added, { products: ["entervo-connect"], cellComputers: ["CC-RAI"], facilities: ["RAI P1"] });
});
