import assert from "node:assert/strict";
import { test } from "node:test";
import { isStuck } from "./stuck";

const now = new Date("2026-12-29T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 24 * 60 * 60 * 1000);
const task = (over: Partial<Parameters<typeof isStuck>[0]> = {}) => ({ status: "IN_PROGRESS", updatedAt: daysAgo(5), comments: [], timeLogs: [], ...over });

test("a task in progress or review with no activity for more than 3 days is stuck", () => {
  assert.equal(isStuck(task(), now), true);
  assert.equal(isStuck(task({ status: "REVIEW" }), now), true);
  assert.equal(isStuck(task({ updatedAt: daysAgo(2) }), now), false);
  for (const status of ["NEW", "REVISION", "ON_HOLD", "COMPLETED"]) assert.equal(isStuck(task({ status }), now), false);
});

test("a recent comment or logged time means it isn't stuck", () => {
  assert.equal(isStuck(task({ comments: [{}] }), now), false);
  assert.equal(isStuck(task({ timeLogs: [{}] }), now), false);
});
