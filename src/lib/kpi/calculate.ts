import { daysOverdue, getLocalDateString } from "@/lib/timezone";
import type { KpiKey } from "@/lib/kpi/catalog";
import type { KpiPeriod } from "@/lib/kpi/periods";

// The KPI formulas. Pure functions over a list of tasks, so the same code works for a person, a team, a project or the
// whole agency, and can be tested without a database (calculate.test.ts).

const FALLBACK_LOCATION = "DUBAI"; // an unassigned task is judged by the HQ day, as on the dashboard
const DAY_MS = 24 * 60 * 60 * 1000;

export type KpiTask = {
  status: string;
  taskType: string;
  createdAt: Date;
  completedAt: Date | null;
  dueDate: Date;
  revisionCount: number;
  /** The assignee's location: their own calendar day decides what "on time" and "overdue" mean. */
  location: string | null;
  /** The app's existing stuck rule (isStuck), worked out by the caller. */
  stuck: boolean;
};

/** value is null when there was nothing to measure. numerator/denominator let figures be traced and combined. */
export type KpiResult = { value: number | null; numerator: number; denominator: number };

export const rate = (numerator: number, denominator: number): KpiResult => ({
  value: denominator === 0 ? null : numerator / denominator,
  numerator,
  denominator,
});

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Tasks completed within the period, each with the calendar day it was completed on for its assignee. */
export function completedIn(tasks: KpiTask[], period: KpiPeriod) {
  return tasks.flatMap((t) => {
    if (t.status !== "COMPLETED" || !t.completedAt) return [];
    const day = getLocalDateString(t.location ?? FALLBACK_LOCATION, t.completedAt);
    return day >= period.start && day <= period.end ? [{ task: t, completedAt: t.completedAt, day }] : [];
  });
}

/** Days from creating a task to completing it. */
export const cycleDays = (d: { task: KpiTask; completedAt: Date }) => (d.completedAt.getTime() - d.task.createdAt.getTime()) / DAY_MS;

export const isBug = (t: KpiTask) => t.taskType === "BUG";

/** The open tasks as of `now`: how many are overdue and how many are stuck. */
export function openWork(tasks: KpiTask[], now: Date): { overdue: KpiResult; stuck: KpiResult } {
  const open = tasks.filter((t) => t.status !== "COMPLETED" && t.status !== "ON_HOLD");
  return {
    overdue: rate(open.filter((t) => (daysOverdue(t.dueDate, t.location ?? FALLBACK_LOCATION, now) ?? 0) > 0).length, open.length),
    stuck: rate(open.filter((t) => t.stuck).length, open.length),
  };
}

/** The main KPIs for one set of tasks. Bugs are left out: they are measured by the bug KPIs in project-calculate.ts. */
export function calculateKpis(tasks: KpiTask[], period: KpiPeriod, now: Date): Record<KpiKey, KpiResult> {
  const planned = tasks.filter((t) => !isBug(t));
  const done = completedIn(planned, period);
  const { overdue, stuck } = openWork(planned, now);

  return {
    ON_TIME: rate(done.filter((d) => d.day <= d.task.dueDate.toISOString().slice(0, 10)).length, done.length),
    FIRST_PASS: rate(done.filter((d) => d.task.revisionCount === 0).length, done.length),
    TASK_CYCLE_TIME: { value: median(done.map(cycleDays)), numerator: done.length, denominator: done.length },
    OVERDUE: overdue,
    STUCK: stuck,
  };
}
