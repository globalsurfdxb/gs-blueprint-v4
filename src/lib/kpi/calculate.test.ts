import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateKpis, median, type KpiTask } from "./calculate";
import { periodOf, periodsBetween } from "./periods";

const WEEK = periodOf("WEEK", "2026-12-23"); // Mon 21 to Sun 27 December
const NOW = new Date("2026-12-27T08:00:00Z");

const task = (over: Partial<KpiTask> = {}): KpiTask => ({
  status: "COMPLETED",
  taskType: "STANDARD",
  createdAt: new Date("2026-12-20T08:00:00Z"),
  completedAt: new Date("2026-12-22T08:00:00Z"),
  dueDate: new Date("2026-12-22T00:00:00Z"),
  revisionCount: 0,
  location: "DUBAI",
  stuck: false,
  ...over,
});
const open = (over: Partial<KpiTask> = {}) => task({ status: "IN_PROGRESS", completedAt: null, ...over });

test("weeks run Monday to Sunday and months to their last day, across a year end", () => {
  assert.deepEqual(WEEK, { type: "WEEK", start: "2026-12-21", end: "2026-12-27" });
  assert.deepEqual(periodOf("WEEK", "2027-01-01"), { type: "WEEK", start: "2026-12-28", end: "2027-01-03" });
  assert.equal(periodOf("MONTH", "2028-02-10").end, "2028-02-29");
  assert.deepEqual(
    periodsBetween("MONTH", "2026-11-15", "2027-01-02").map((p) => p.start),
    ["2026-11-01", "2026-12-01", "2027-01-01"],
  );
});

test("on-time delivery: finishing on the due date counts, the day after doesn't, bugs are left out", () => {
  const k = calculateKpis(
    [task(), task({ completedAt: new Date("2026-12-23T08:00:00Z") }), task({ taskType: "BUG" })],
    WEEK,
    NOW,
  );
  assert.deepEqual(k.ON_TIME, { value: 0.5, numerator: 1, denominator: 2 });
});

test("on-time delivery uses the assignee's own day", () => {
  // 19:00 UTC on the 22nd is 23:00 in Dubai (still on time) but 00:30 on the 23rd in India (late).
  const at = new Date("2026-12-22T19:00:00Z");
  assert.equal(calculateKpis([task({ completedAt: at })], WEEK, NOW).ON_TIME.numerator, 1);
  assert.equal(calculateKpis([task({ completedAt: at, location: "INDIA" })], WEEK, NOW).ON_TIME.numerator, 0);
});

test("only tasks completed inside the period count, by local day", () => {
  const k = calculateKpis(
    [
      task({ completedAt: new Date("2026-12-20T19:00:00Z") }), // Sunday 23:00 in Dubai: the week before
      task({ completedAt: new Date("2026-12-20T21:00:00Z") }), // Monday 01:00 in Dubai: this week
      task({ completedAt: new Date("2026-12-27T21:00:00Z") }), // the next Monday
    ],
    WEEK,
    NOW,
  );
  assert.equal(k.ON_TIME.denominator, 1);
});

test("first-pass approval counts tasks never sent back", () => {
  const k = calculateKpis([task(), task(), task({ revisionCount: 2 }), task({ taskType: "BUG", revisionCount: 1 })], WEEK, NOW);
  assert.deepEqual(k.FIRST_PASS, { value: 2 / 3, numerator: 2, denominator: 3 });
});

test("cycle time is the median, so one very old task doesn't distort it", () => {
  const k = calculateKpis([task(), task(), task({ createdAt: new Date("2026-06-01T08:00:00Z") })], WEEK, NOW);
  assert.equal(k.TASK_CYCLE_TIME.value, 2);
  assert.equal(median([1, 2, 3, 10]), 2.5);
});

test("overdue work: due today isn't late; on hold and completed tasks aren't open", () => {
  const k = calculateKpis(
    [
      open({ dueDate: new Date("2026-12-26T00:00:00Z") }),
      open({ dueDate: new Date("2026-12-27T00:00:00Z") }),
      open({ status: "ON_HOLD", dueDate: new Date("2026-12-01T00:00:00Z") }),
      task(),
    ],
    WEEK,
    NOW,
  );
  assert.deepEqual(k.OVERDUE, { value: 0.5, numerator: 1, denominator: 2 });
});

test("stuck work is counted out of the open tasks", () => {
  assert.deepEqual(calculateKpis([open({ stuck: true }), open(), open(), open()], WEEK, NOW).STUCK, {
    value: 0.25,
    numerator: 1,
    denominator: 4,
  });
});

test("bugs change none of the main KPIs", () => {
  const late = { dueDate: new Date("2026-12-01T00:00:00Z") };
  const planned = [task(), task({ revisionCount: 1 }), open(late), open()];
  const bugs = [task({ taskType: "BUG", ...late, createdAt: new Date("2026-06-01T08:00:00Z"), revisionCount: 3 }), open({ taskType: "BUG", ...late, stuck: true })];
  assert.deepEqual(calculateKpis([...planned, ...bugs], WEEK, NOW), calculateKpis(planned, WEEK, NOW));
  assert.equal(calculateKpis(bugs, WEEK, NOW).OVERDUE.value, null);
});

test("nothing to measure gives no value rather than 0%", () => {
  const k = calculateKpis([], WEEK, NOW);
  assert.equal(k.ON_TIME.value, null);
  assert.equal(k.TASK_CYCLE_TIME.value, null);
  assert.equal(k.OVERDUE.value, null);
});
