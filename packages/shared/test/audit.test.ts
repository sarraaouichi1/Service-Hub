/**
 * The audit trail's record of what changed: field by field, with the names
 * people use, and credentials as changed but never with their value.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CELL_SECRET_FIELDS, SECRET_FIELDS, auditActionLabel, changeLines, configurationChanges, fieldLabel, valueChanges } from "../src/index.js";
import type { OnboardingForm } from "../src/index.js";

const cell = { key: "cc-1", name: "CC-01", cellId: "7020", url: "cc.example.com", ip: "198.51.100.20", port: "443", uiUserId: "ops", uiPassword: "secret-1", deviceId: "", sshPort: "" };
const before: OnboardingForm = {
  product: "smart-web-pay", opName: "Medway Hospital", phone: "+44 1634 830000", purchaseNumber: "PO-1", contractDate: "2027-12-31",
  pspKey: "key-1",
  cellComputers: [cell],
  facilities: [{ id: "4439", name: "Car Park D", city: "Gillingham", cellComputer: "cc-1", services: ["smart-web-pay"] }],
  pspConfig: { fields: { storeId: "FIS-1", sharedSecret: "shh" }, methods: ["visa"] },
};

test("a field's change reads with its label, old and new value", () => {
  const changes = configurationChanges(before, { ...before, phone: "+44 1634 999000", purchaseNumber: "PO-2" });
  assert.deepEqual(changes.map((c) => [c.label, c.from, c.to]), [
    ["Phone Number", "+44 1634 830000", "+44 1634 999000"],
    ["Purchase number", "PO-1", "PO-2"],
  ]);
});

test("nothing changed, nothing recorded", () => {
  assert.deepEqual(configurationChanges(before, structuredClone(before)), []);
});

test("credentials are recorded as changed, never with their value", () => {
  const after = {
    ...before, pspKey: "key-2",
    cellComputers: [{ ...cell, uiPassword: "secret-2" }],
    pspConfig: { fields: { storeId: "FIS-1", sharedSecret: "new-shh" }, methods: ["visa"] },
  };
  const changes = configurationChanges(before, after);
  assert.ok(changes.every((c) => c.secret === true && c.from === "" && c.to === ""), JSON.stringify(changes));
  assert.deepEqual(changes.map((c) => c.label).sort(), ["Cell computer CC-01 · UI password", "Payment provider API key", "Payment provider setting Shared secret"]);
  for (const value of ["key-1", "key-2", "secret-1", "secret-2", "shh", "new-shh"]) assert.ok(!JSON.stringify(changes).includes(value), value);
  assert.deepEqual(changeLines(changes.slice(0, 1)), [`${changes[0]!.label}: changed (hidden)`]);
});

test("a cell computer renamed is a rename, matched by its key", () => {
  const changes = configurationChanges(before, { ...before, cellComputers: [{ ...cell, name: "CC-North", ip: "198.51.100.21" }] });
  assert.deepEqual(changes.map((c) => [c.field, c.label, c.from, c.to]), [
    ["cellComputers.cc-1.name", "Cell computer CC-North · Name", "CC-01", "CC-North"],
    ["cellComputers.cc-1.ip", "Cell computer CC-North · IP address", "198.51.100.20", "198.51.100.21"],
  ]);
});

test("car parks and products: added, changed, removed", () => {
  const after = {
    ...before, product: "smart-web-pay,entervo-connect",
    facilities: [{ id: "5000", name: "Car Park E", city: "Chatham", cellComputer: "cc-1", services: ["smart-web-pay"] }],
  };
  const changes = configurationChanges(before, after, (id) => ({ "smart-web-pay": "entervo smart web pay", "entervo-connect": "entervo connect" })[id] ?? id);
  assert.deepEqual(changes.map((c) => [c.label, c.from, c.to]), [
    ["Products", "entervo smart web pay", "entervo smart web pay, entervo connect"],
    ["Car park Car Park E", "", "added"],
    ["Car park Car Park D", "present", "removed"],
  ]);
});

test("a submission lists what was filled in", () => {
  const changes = configurationChanges({}, before);
  assert.ok(changes.length > 5);
  assert.ok(changes.every((c) => c.from === "" || c.from === "present"));
  assert.ok(!JSON.stringify(changes).includes("secret-1"));
});

test("flat records: users, rules, settings", () => {
  assert.deepEqual(
    valueChanges({ roles: ["Requester"], status: "active", name: "Ada" }, { roles: ["DevOps"], status: "inactive", name: "Ada" }),
    [{ field: "roles", label: "Roles", from: "Requester", to: "DevOps" }, { field: "status", label: "Status", from: "active", to: "inactive" }],
  );
  assert.deepEqual(valueChanges({ active: true }, { active: false }, { active: "Active" }), [{ field: "active", label: "Active", from: "on", to: "off" }]);
  assert.deepEqual(valueChanges({ password: "a" }, { password: "b" }), [{ field: "password", label: "Password", from: "", to: "", secret: true }]);
});

test("labels and action names read as words", () => {
  assert.equal(fieldLabel("purchaseNumber"), "Purchase number");
  assert.equal(fieldLabel("someNewField"), "Some new field");
  assert.equal(auditActionLabel("request.confirmed"), "Released to DevOps");
  assert.equal(auditActionLabel("request.something-new"), "request.something-new");
});

test("every credential the API keeps write-only is masked in the trail too", () => {
  for (const key of SECRET_FIELDS) {
    const [change] = configurationChanges({}, { [key]: "s3cret" } as OnboardingForm);
    assert.deepEqual([change?.secret, change?.to], [true, ""], key);
  }
  for (const key of CELL_SECRET_FIELDS) {
    const changes = configurationChanges({ cellComputers: [cell] }, { cellComputers: [{ ...cell, [key]: "s3cret-new" }] });
    assert.ok(changes.length > 0 && changes.every((c) => c.secret === true), key);
  }
});
