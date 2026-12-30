// Several projects taken together (a client's, or all in view), and how one project stands. Pure.

import { BUDGET_WARNING, KPI_CATALOG, PROJECT_KPI_CATALOG, type KpiDef } from "@/lib/kpi/catalog";
import { plotValue } from "@/lib/kpi/present";
import type { KpiFigure, KpiFigures } from "@/lib/kpi/view";

const ALL = [...KPI_CATALOG, ...PROJECT_KPI_CATALOG];
export const BUDGET_KPI = PROJECT_KPI_CATALOG.find((k) => k.key === "BUDGET")!;

/** How many projects have used more than their budget: what several projects show in place of one budget. */
export const OVER_BUDGET: KpiDef = {
  ...BUDGET_KPI,
  name: "Projects over budget",
  description: "Projects that have used more hours than allocated, out of those with an hours budget.",
  kind: "count",
  of: "with a budget",
  none: "No hours budgets",
};

/** The figures of several projects as one. Percentages and counts add up; a median (days) can't be combined, so it is left
 * out, and BUDGET becomes the number of projects over theirs. */
export function combine(projects: KpiFigures[]): KpiFigures {
  const out: KpiFigures = {};
  for (const k of ALL) {
    const figures = projects.flatMap((p) => p[k.key] ?? []);
    if (figures.length === 0 || k.kind === "days") continue;
    const sum = (pick: (f: KpiFigure) => number) => figures.reduce((n, f) => n + pick(f), 0);
    const [numerator, denominator] =
      k.kind === "budget" ? [sum((f) => ((plotValue(k, f) ?? 0) > 100 ? 1 : 0)), figures.length] : [sum((f) => f.numerator), sum((f) => f.denominator)];
    out[k.key] = { value: numerator / denominator, numerator, denominator };
  }
  return out;
}

/** Overdue work, tasks and bugs together: either means a project needs watching. */
export const overdueCount = (f: KpiFigures) => (f.OVERDUE?.numerator ?? 0) + (f.BUG_OVERDUE?.numerator ?? 0);

export type ProjectTone = "ahead" | "behind" | "problem" | "none";

/** Over budget, worth watching (close to the budget, or overdue work), neither, or nothing measured. */
export function projectTone(f: KpiFigures): ProjectTone {
  const used = plotValue(BUDGET_KPI, f.BUDGET) ?? 0;
  if (used > 100) return "problem";
  if (used >= BUDGET_WARNING || overdueCount(f) > 0) return "behind";
  return Object.keys(f).length > 0 ? "ahead" : "none";
}
