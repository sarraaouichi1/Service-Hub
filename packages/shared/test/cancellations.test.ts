/**
 * Cancellations' days and tasks (cancellations.ts): "off from the 14th" means
 * the 13th is the last day, days are Germany's, and each team's task opens
 * when it should.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, cancellationToday, daysBetween, formatDay, isDay, lastActiveDay, openTasks, recordCancellationSchema, taskDue } from "../src/index.js";

test("off from the 14th: the 13th is the last day it works", () => {
  assert.equal(lastActiveDay("2027-04-14"), "2027-04-13");
  assert.equal(lastActiveDay("2027-03-01"), "2027-02-28");
  assert.equal(formatDay("2027-04-14"), "14 Apr 2027");
  assert.equal(formatDay("2027-01-05"), "5 Jan 2027");
});

test("days are counted across months and years", () => {
  assert.equal(addDays("2026-12-25", 14), "2027-01-08");
  assert.equal(addDays("2027-04-14", -14), "2027-03-31");
  assert.equal(daysBetween("2027-04-14", "2027-04-17"), 3);
});

test("a day is a real day", () => {
  assert.deepEqual(["2027-04-14", "2027-02-29", "2028-02-29", "14.04.2027", ""].map(isDay), [true, false, true, false, false]);
});

test("today is Germany's: 23:30 UTC on the 13th is already the 14th there", () => {
  assert.equal(cancellationToday(new Date("2027-04-13T23:30:00Z")), "2027-04-14");
  assert.equal(cancellationToday(new Date("2027-04-13T21:30:00Z")), "2027-04-13");
});

test("recording needs products, a date and the customer's reference", () => {
  assert.equal(recordCancellationSchema.safeParse({ products: ["smart-validation"], endsOn: "2027-04-14", reference: "Letter" }).success, true);
  const bad = recordCancellationSchema.safeParse({ products: [], endsOn: "2027-02-30", reference: " " });
  assert.deepEqual(bad.success ? [] : bad.error.issues.map((i) => i.path[0]).sort(), ["endsOn", "products", "reference"]);
});

test("each team's task opens when it should, and closes when confirmed", () => {
  const base = { status: "scheduled" as const, noticeSentAt: null, switchedOffAt: null, invoicingStoppedAt: null };
  assert.deepEqual(openTasks(base), ["invoicing"], "before the date there is nothing to switch off");
  assert.equal(taskDue(base, "invoicing"), true, "invoicing may be stopped from recording on, so it is asked at once");
  assert.equal(taskDue({ ...base, noticeSentAt: "x" }, "invoicing"), true);
  const due = { ...base, status: "due" as const, noticeSentAt: "x" };
  assert.deepEqual(openTasks(due), ["switch-off", "invoicing"]);
  assert.deepEqual(openTasks({ ...due, switchedOffAt: "x" }), ["invoicing"]);
  assert.deepEqual(openTasks({ ...due, status: "withdrawn" as const }), []);
});

test("an administrator may do any step but isn't counted as the team asked to", async () => {
  const { holdsStep, can, permissionsFor } = await import("../src/index.js");
  assert.equal(holdsStep(["Sales"], "payment:confirm"), true);
  assert.equal(holdsStep(["Admin"], "payment:confirm"), false);
  assert.equal(can(permissionsFor(["Admin"]), "payment:confirm"), true, "still allowed to confirm");
  assert.equal(holdsStep(["Admin", "DevOps"], "project:deploy"), true);
});
