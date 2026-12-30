import assert from "node:assert/strict";
import { test } from "node:test";
import { KPI_CATALOG, type KpiKey } from "./catalog";
import { change, plotValue, present } from "./present";

const kpi = (key: KpiKey) => KPI_CATALOG.find((k) => k.key === key)!;
const fig = (value: number, numerator: number, denominator: number) => ({ value, numerator, denominator });

test("a higher rate is good, longer cycle time and more overdue work are not", () => {
  assert.deepEqual(change(kpi("ON_TIME"), fig(0.9, 9, 10), fig(0.8, 8, 10)), { text: "10 pts", direction: "up", good: true });
  assert.deepEqual(change(kpi("TASK_CYCLE_TIME"), fig(4, 8, 8), fig(3, 8, 8)), { text: "1 day", direction: "up", good: false });
  assert.deepEqual(change(kpi("OVERDUE"), fig(1, 1, 9), fig(3, 3, 9)), { text: "2", direction: "down", good: true });
  assert.equal(change(kpi("ON_TIME"), fig(0.9, 9, 10), fig(0.9, 18, 20))?.direction, "same");
});

test("a figure from too few tasks is neither plotted nor compared, but a count always is", () => {
  assert.equal(plotValue(kpi("FIRST_PASS"), fig(1, 4, 4)), null);
  assert.equal(present(kpi("FIRST_PASS"), fig(1, 4, 4)).basis, "Too few: 4 tasks");
  assert.equal(change(kpi("FIRST_PASS"), fig(0.9, 9, 10), fig(1, 4, 4)), null);
  assert.equal(change(kpi("FIRST_PASS"), fig(0.9, 9, 10), undefined), null);
  assert.equal(plotValue(kpi("STUCK"), fig(0, 0, 1)), 0);
});
