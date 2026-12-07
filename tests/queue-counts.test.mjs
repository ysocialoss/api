import assert from "node:assert/strict";
import test from "node:test";
import { shapeQueueCounts } from "../src/queue-counts.ts";

const row = { reports: "4", appeals: 2, waitlist: "17", flags: 0, contact: "3", safety: "1" };

test("admins see every queue as numbers", () => {
  assert.deepEqual(shapeQueueCounts(row, true), { reports: 4, appeals: 2, waitlist: 17, flags: 0, contact: 3, safety: 1 });
});

test("moderators do not receive admin-only queues", () => {
  const counts = shapeQueueCounts(row, false);
  assert.equal(counts.contact, null);
  assert.equal(counts.safety, null);
  assert.equal(counts.reports, 4);
});

test("missing, negative and invalid values become zero", () => {
  const counts = shapeQueueCounts({ reports: null, appeals: undefined, waitlist: "-3", flags: "abc", contact: 2.9, safety: NaN }, true);
  assert.deepEqual(counts, { reports: 0, appeals: 0, waitlist: 0, flags: 0, contact: 2, safety: 0 });
});
