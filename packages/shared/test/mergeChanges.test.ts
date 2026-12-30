import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeChanges } from "../src/audit.js";

test("mergeChanges: a change corrected on resubmission reads against where it started", () => {
  const merged = mergeChanges([
    [{ field: "cellComputers.a.ip", label: "IP", from: "1.1.1.1", to: "2.2.2.2" }, { field: "city", label: "City", from: "Leeds", to: "York" }],
    [{ field: "cellComputers.a.ip", label: "IP", from: "2.2.2.2", to: "3.3.3.3" }, { field: "city", label: "City", from: "York", to: "Leeds" }],
  ]);
  assert.deepEqual(merged.map((c) => [c.field, c.from, c.to]), [["cellComputers.a.ip", "1.1.1.1", "3.3.3.3"]]);
});

test("mergeChanges: a credential stays listed, as changed", () => {
  const merged = mergeChanges([[{ field: "pspKey", label: "PSP key", from: "", to: "", secret: true }]]);
  assert.equal(merged.length, 1);
});
