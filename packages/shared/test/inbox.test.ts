import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIVITY_GROUPS, activityGroupOf, activityQuerySchema, isArchived, notificationCategory,
  notificationMarkSchema, notificationQuerySchema, NOTIFICATION_ARCHIVE_DAYS,
} from "../src/index.js";

test("a step that hands over work asks only those who hold it to act", () => {
  assert.equal(notificationCategory("delivery-check", true), "action");
  assert.equal(notificationCategory("delivery-check", false), "update");
  assert.equal(notificationCategory("sent-back", true), "action");
  assert.equal(notificationCategory("onboarded", true), "update");
  assert.equal(notificationCategory("rejected", true), "update");
  assert.equal(notificationCategory("comment", true), "comment");
  assert.equal(notificationCategory(null, true), "update");
});

test("notifications are archived after 90 days", () => {
  const now = new Date("2026-12-21T12:00:00Z");
  const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
  assert.equal(isArchived(days(NOTIFICATION_ARCHIVE_DAYS - 1), now), false);
  assert.equal(isArchived(days(NOTIFICATION_ARCHIVE_DAYS + 1), now), true);
});

test("every activity group's actions belong to it alone", () => {
  for (const g of ACTIVITY_GROUPS) for (const a of g.actions) assert.equal(activityGroupOf(a), g.id);
  assert.equal(activityGroupOf("user.updated"), "other");
  const all = ACTIVITY_GROUPS.flatMap((g) => [...g.actions]);
  assert.equal(new Set(all).size, all.length);
});

test("the list filters are checked the same on both sides", () => {
  assert.equal(notificationQuerySchema.parse({}).view, "inbox");
  assert.equal(notificationQuerySchema.safeParse({ view: "everything" }).success, false);
  assert.equal(notificationQuerySchema.safeParse({ limit: "500" }).success, false);
  assert.equal(activityQuerySchema.parse({}).scope, "all");
  assert.equal(activityQuerySchema.safeParse({ group: "live" }).success, true);
  assert.equal(activityQuerySchema.safeParse({ group: "other" }).success, true);
  assert.equal(activityQuerySchema.safeParse({ group: "nonsense" }).success, false);
});

test("a mark names notifications or asks for all", () => {
  assert.equal(notificationMarkSchema.safeParse({ read: true }).success, false);
  assert.equal(notificationMarkSchema.safeParse({ ids: [], read: true }).success, false);
  assert.equal(notificationMarkSchema.safeParse({ ids: [3], read: false }).success, true);
  assert.equal(notificationMarkSchema.safeParse({ all: true }).success, true);
});
