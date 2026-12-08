/**
 * Who may send back, reject, reopen, withdraw and resubmit a request, and
 * where each leaves it. The API and the web app both read these answers.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionTarget, availableActions, permissionsFor, type UserRole } from "../src/index.js";

const as = (role: UserRole) => permissionsFor([role]);

test("whoever holds a step may send it back", () => {
  // Sales corrects and approves, or rejects: it doesn't send requests back.
  assert.deepEqual(availableActions({ status: "sales-approval" }, as("Sales")), ["reject"]);
  assert.deepEqual(availableActions({ status: "sales-approval" }, as("Admin")), ["reject", "withdraw"]);
  assert.deepEqual(availableActions({ status: "approved" }, as("DevOps")), ["send-back"]);
  assert.deepEqual(availableActions({ status: "approved" }, as("Sales")), []);
  assert.deepEqual(availableActions({ status: "sales-approval" }, as("DevOps")), []);
});

test("the submitter resubmits and withdraws their own request, nobody else's", () => {
  assert.deepEqual(availableActions({ status: "changes-requested", mine: true }, as("Customer")), ["resubmit", "withdraw"]);
  assert.deepEqual(availableActions({ status: "changes-requested", mine: false }, as("Customer")), []);
  assert.deepEqual(availableActions({ status: "sales-approval", mine: true }, as("Partner")), ["withdraw"]);
  assert.deepEqual(availableActions({ status: "onboarded", mine: true }, as("Partner")), []);
});

test("only Sales rejects and reopens", () => {
  assert.ok(availableActions({ status: "changes-requested" }, as("Sales")).includes("reject"));
  assert.deepEqual(availableActions({ status: "rejected" }, as("Sales")), ["reopen"]);
  assert.deepEqual(availableActions({ status: "rejected", mine: true }, as("Customer")), []);
  assert.ok(!availableActions({ status: "approved" }, as("Sales")).includes("reject"));
});

test("an administrator may act on any open request", () => {
  assert.deepEqual(availableActions({ status: "approved" }, as("Admin")), ["send-back", "withdraw"]);
  assert.deepEqual(availableActions({ status: "changes-requested" }, as("Admin")), ["resubmit", "reject", "withdraw"]);
  assert.deepEqual(availableActions({ status: "withdrawn" }, as("Admin")), []);
});

test("each action's destination", () => {
  assert.equal(actionTarget("send-back", {}, "sales-approval"), "changes-requested");
  assert.equal(actionTarget("resubmit", { sentBackFrom: "approved" }, "sales-approval"), "approved");
  assert.equal(actionTarget("resubmit", { sentBackFrom: "" }, "approved"), "approved");
  assert.equal(actionTarget("reopen", {}, "sales-approval"), "sales-approval");
  assert.equal(actionTarget("withdraw", {}, "sales-approval"), "withdrawn");
});
