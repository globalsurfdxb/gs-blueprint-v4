import assert from "node:assert/strict";
import { test } from "node:test";
import type { KpiTask } from "./calculate";
import { periodOf } from "./periods";
import { calculateProjectKpis, postsOf, type KpiBudget, type ProjectWork } from "./project-calculate";
import { combine, projectTone } from "./project-summary";

const TODAY = "2026-12-27";
const NOW = new Date("2026-12-27T08:00:00Z");
const WEEK = periodOf("WEEK", "2026-12-23"); // Mon 21 to Sun 27 December
const DEC = periodOf("MONTH", TODAY);
const NOV = periodOf("MONTH", "2026-11-10");

const work = (over: Partial<ProjectWork> = {}): ProjectWork => ({ tasks: [], posts: [], sprints: [], budget: null, ...over });
const budget = (over: Partial<KpiBudget> = {}): KpiBudget => ({
  hours: 10,
  monthly: false,
  closed: false,
  createdOn: "2026-10-01",
  secondsByDay: new Map([["2026-11-05", 4 * 3600], ["2026-12-05", 2 * 3600], ["2026-12-22", 6 * 3600]]),
  ...over,
});
const used = (b: KpiBudget, p = DEC) => calculateProjectKpis(work({ budget: b }), p, NOW).BUDGET.value;
const bug = (over: Partial<KpiTask> = {}): KpiTask => ({
  status: "COMPLETED",
  taskType: "BUG",
  createdAt: new Date("2026-12-20T08:00:00Z"),
  completedAt: new Date("2026-12-22T08:00:00Z"),
  dueDate: new Date("2026-12-22T00:00:00Z"),
  revisionCount: 0,
  location: "DUBAI",
  stuck: false,
  ...over,
});

test("a one-time budget counts all hours up to the end of the period, a monthly one starts again each month", () => {
  assert.equal(used(budget()), 1.2);
  assert.equal(used(budget(), NOV), 0.4);
  assert.equal(used(budget({ monthly: true })), 0.8);
  assert.equal(used(budget({ monthly: true }), NOV), 0.4);
  // A week shows how much of its month's hours are used by the end of it.
  assert.equal(used(budget({ monthly: true }), WEEK), 0.8);
  assert.equal(used(budget({ monthly: true }), periodOf("WEEK", "2026-12-08")), 0.2);
});

test("no budget figure without a budget, before the project existed, or once closed with no hours in the period", () => {
  assert.equal(calculateProjectKpis(work(), DEC, NOW).BUDGET.value, null);
  assert.equal(used(budget({ createdOn: "2026-12-01" }), NOV), null);
  assert.equal(used(budget({ closed: true })), 1.2);
  assert.equal(used(budget({ closed: true }), periodOf("WEEK", "2026-12-15")), null);
  assert.equal(used(budget({ secondsByDay: new Map() })), 0);
});

test("content on time: approved on the publish day counts, later or never doesn't, and today's posts aren't judged yet", () => {
  const posts = [
    { publishDate: "2026-12-21", readyOn: "2026-12-20" },
    { publishDate: "2026-12-22", readyOn: "2026-12-22" },
    { publishDate: "2026-12-23", readyOn: "2026-12-24" },
    { publishDate: "2026-12-24", readyOn: null },
    { publishDate: TODAY, readyOn: null },
    { publishDate: "2026-12-14", readyOn: null },
  ];
  assert.deepEqual(calculateProjectKpis(work({ posts }), WEEK, NOW).CONTENT_ON_TIME, { value: 0.5, numerator: 2, denominator: 4 });
});

test("posts: a chain is judged by its last task, and both halves of a pair must be approved", () => {
  const publishDate = new Date("2026-12-22T00:00:00Z");
  const t = (id: string, approved: string | null, over: { pairedContentTaskId?: string; successorTask?: { id: string } } = {}) => ({
    id,
    publishDate,
    pairedContentTaskId: null,
    successorTask: null,
    calendarApprovedAt: approved ? new Date(approved) : null,
    ...over,
  });
  const ready = (list: ReturnType<typeof t>[]) => postsOf(list, "DUBAI").map((p) => p.readyOn);
  // Sent on to Design: only the Design task counts.
  assert.deepEqual(ready([t("c", null, { successorTask: { id: "d" } }), t("d", "2026-12-20T08:00:00Z")]), ["2026-12-20"]);
  // Still with Content.
  assert.deepEqual(ready([t("c", null)]), [null]);
  // A pair is ready on the later approval, by the Dubai day (21:00 UTC is already the next day there).
  assert.deepEqual(ready([t("c", "2026-12-20T08:00:00Z"), t("d", "2026-12-21T21:00:00Z", { pairedContentTaskId: "c" })]), ["2026-12-22"]);
  assert.deepEqual(ready([t("c", "2026-12-20T08:00:00Z"), t("d", null, { pairedContentTaskId: "c" })]), [null]);
});

test("sprint completion adds up the sprints that ended in the period", () => {
  const sprints = [
    { endDate: "2026-12-21", completed: 4, total: 5 },
    { endDate: "2026-12-27", completed: 2, total: 5 },
    { endDate: "2026-12-20", completed: 0, total: 9 },
  ];
  assert.deepEqual(calculateProjectKpis(work({ sprints }), WEEK, NOW).SPRINT_DONE, { value: 0.6, numerator: 6, denominator: 10 });
});

test("bug figures leave ordinary tasks and open bugs out", () => {
  const tasks = [bug(), bug({ revisionCount: 2, createdAt: new Date("2026-12-18T08:00:00Z") }), bug({ taskType: "STANDARD", revisionCount: 1 }), bug({ status: "REVIEW", completedAt: null })];
  const k = calculateProjectKpis(work({ tasks }), WEEK, NOW);
  assert.deepEqual(k.BUG_REOPEN, { value: 0.5, numerator: 1, denominator: 2 });
  assert.deepEqual(k.BUG_FIX_TIME, { value: 3, numerator: 2, denominator: 2 });
});

test("overdue and stuck bugs are counted out of the open bugs, on hold and ordinary tasks left out", () => {
  const open = (over: Partial<KpiTask> = {}) => bug({ status: "IN_PROGRESS", completedAt: null, ...over });
  const tasks = [open(), open({ dueDate: new Date("2026-12-27T00:00:00Z"), stuck: true }), open({ status: "ON_HOLD" }), open({ taskType: "STANDARD", stuck: true }), bug()];
  const k = calculateProjectKpis(work({ tasks }), WEEK, NOW);
  assert.deepEqual(k.BUG_OVERDUE, { value: 0.5, numerator: 1, denominator: 2 });
  assert.deepEqual(k.BUG_STUCK, { value: 0.5, numerator: 1, denominator: 2 });
});

test("projects together: percentages add up, budgets become a count of those over, medians are left out", () => {
  const f = (value: number, numerator: number, denominator: number) => ({ value, numerator, denominator });
  const a = { BUDGET: f(1.2, 12, 10), ON_TIME: f(0.5, 1, 2), TASK_CYCLE_TIME: f(3, 2, 2) };
  const b = { BUDGET: f(0.5, 5, 10), ON_TIME: f(1, 8, 8) };
  assert.deepEqual(combine([a, b, {}]), { BUDGET: f(0.5, 1, 2), ON_TIME: f(0.9, 9, 10) });
  assert.deepEqual([a, b, { ...b, OVERDUE: f(0.5, 1, 2) }, { ...b, BUG_OVERDUE: f(0.5, 1, 2) }, {}].map(projectTone), ["problem", "ahead", "behind", "behind", "none"]);
});
