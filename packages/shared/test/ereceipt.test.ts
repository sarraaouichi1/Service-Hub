/**
 * e-receipt, as the Confluence page "e-receipt core onboarding flow
 * (status-quo)" describes it: what the form asks, what it requires, and the
 * credentials DevOps hands back.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  askedFor, draftFieldErrors, eReceiptOptions, facilityServices, handoverSchema, needsFacilities, needsHandover,
} from "../src/index.js";

const complete = {
  product: "e-receipt", erOptions: "qr", opName: "Central Garage", opId: "61234", address: "Hohe Straße 12", city: "Köln", country: "DE",
  tplName: "Core A", tplId: "77", orderId: "4500", erContact: "Anna", contractDate: "2099-12-31", purchaseNumber: "PO-1",
  cellComputers: [{ key: "cc-1", name: "", cellId: "4438", url: "", ip: "", port: "", uiUserId: "", uiPassword: "", deviceId: "", sshPort: "" }],
};

test("a complete e-receipt request needs no car park and nothing else", () => {
  assert.deepEqual(draftFieldErrors(complete), {});
});

test("it asks only what the page lists", () => {
  for (const key of ["opName", "opId", "address", "city", "country", "tplName", "erPortalCity", "cell.cellId", "cell.subdomain"]) assert.equal(askedFor(["e-receipt"], key), true, key);
  for (const key of ["opEmail", "phone", "lang", "currency", "cell.ip", "cell.uiUserId", "cell.uiPassword", "cell.name"]) assert.equal(askedFor(["e-receipt"], key), false, key);
});

test("its options, the portal's names and the TPL details are required", () => {
  assert.equal(draftFieldErrors({ ...complete, erOptions: "" }).erOptions, "Choose QR-code download, portal access, or both");
  const portal = draftFieldErrors({ ...complete, erOptions: "qr,portal" });
  assert.ok(portal.erPortalCity && portal.erPortalCarPark);
  assert.equal(draftFieldErrors({ ...complete, orderId: "" }).orderId, "Order ID is required for e-receipt");
  assert.deepEqual(eReceiptOptions("portal,nonsense,qr"), ["portal", "qr"]);
});

test("car parks are needed as soon as another product is there, and never run e-receipt", () => {
  assert.equal(needsFacilities(["e-receipt"]), false);
  assert.equal(needsFacilities(["e-receipt", "smart-web-pay"]), true);
  assert.equal(needsFacilities([]), true);
  assert.deepEqual(facilityServices(["smart-web-pay", "e-receipt"]), ["smart-web-pay"]);
  assert.equal(draftFieldErrors({ ...complete, product: "e-receipt,smart-validation" }).facilities, "Add at least one facility");
});

test("a subdomain wish follows the basic rule", () => {
  const withWish = (subdomain: string) => draftFieldErrors({ ...complete, cellComputers: [{ ...complete.cellComputers[0]!, subdomain }] }).cellComputers;
  assert.equal(withWish("central-garage"), undefined);
  assert.ok(withWish("Central Garage")?.includes("lowercase letters"));
  assert.ok(withWish("-garage")?.includes("lowercase letters"));
});

test("only a new e-receipt onboarding needs credentials, and all three of them", () => {
  assert.equal(needsHandover({ product: "e-receipt", kind: "onboarding" }), true);
  assert.equal(needsHandover({ product: "smart-web-pay,e-receipt" }), true);
  assert.equal(needsHandover({ product: "e-receipt", kind: "change" }), false);
  assert.equal(needsHandover({ product: "smart-web-pay" }), false);
  assert.equal(handoverSchema.safeParse({ tenantName: "t", clientId: "c" }).success, false);
  assert.equal(handoverSchema.safeParse({ tenantName: "t", clientId: "c", clientSecret: "s" }).success, true);
});
