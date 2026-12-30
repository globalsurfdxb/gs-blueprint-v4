import { getLocalDateString } from "@/lib/timezone";
import { completedIn, cycleDays, isBug, median, openWork, rate, type KpiResult, type KpiTask } from "@/lib/kpi/calculate";
import type { ProjectKpiKey } from "@/lib/kpi/catalog";
import { AGENCY_LOCATION, periodOf, type KpiPeriod } from "@/lib/kpi/periods";

// The project KPI formulas: budget, content calendar, sprints and bugs. Pure, like calculate.ts. Days are YYYY-MM-DD.

/** A Content Calendar post. `readyOn` is the day its last part got final approval, or null while any part has not. */
export type KpiPost = { publishDate: string; readyOn: string | null };
/** One team's share of a sprint, as it stood when the sprint ended. */
export type KpiSprint = { endDate: string; completed: number; total: number };
export type KpiBudget = {
  hours: number;
  /** A monthly budget starts again on the 1st; any other covers the whole project. */
  monthly: boolean;
  /** Completed or cancelled: only measured in a period with hours logged. */
  closed: boolean;
  createdOn: string;
  secondsByDay: Map<string, number>;
};
export type ProjectWork = { tasks: KpiTask[]; posts: KpiPost[]; sprints: KpiSprint[]; budget: KpiBudget | null };

const within = (day: string, p: KpiPeriod) => day >= p.start && day <= p.end;

type CalendarTask = {
  id: string;
  publishDate: Date | null;
  pairedContentTaskId: string | null;
  calendarApprovedAt: Date | null;
  successorTask: { id: string } | null;
};

/** The posts behind a list of calendar tasks. A Content task that went on to Design is judged by the Design task, and the
 * two halves of a "Content + Design" post are one post, ready when both are approved. */
export function postsOf<T extends CalendarTask>(tasks: T[], location: string): (KpiPost & { task: T })[] {
  const byPost = new Map<string, T[]>();
  for (const t of tasks) {
    if (t.successorTask || !t.publishDate) continue;
    const key = t.pairedContentTaskId ?? t.id;
    byPost.set(key, [...(byPost.get(key) ?? []), t]);
  }
  return [...byPost.values()].map((parts) => {
    const approved = parts.flatMap((t) => (t.calendarApprovedAt ? [getLocalDateString(location, t.calendarApprovedAt)] : []));
    return {
      task: parts[0],
      publishDate: parts[0].publishDate!.toISOString().slice(0, 10),
      readyOn: approved.length === parts.length ? approved.sort().at(-1)! : null,
    };
  });
}

function budgetUsed(budget: KpiBudget | null, period: KpiPeriod, today: string): KpiResult {
  const none = { value: null, numerator: 0, denominator: 0 };
  if (!budget || budget.hours <= 0 || budget.createdOn > period.end) return none;
  const until = period.end < today ? period.end : today;
  const from = budget.monthly ? periodOf("MONTH", until).start : "";
  let seconds = 0;
  let active = false;
  for (const [day, s] of budget.secondsByDay) {
    if (day >= from && day <= until) seconds += s;
    if (s > 0 && within(day, period)) active = true;
  }
  if (budget.closed && !active) return none;
  const hours = seconds / 3600;
  return { value: hours / budget.hours, numerator: Math.round(hours), denominator: Math.round(budget.hours) };
}

export function calculateProjectKpis(work: ProjectWork, period: KpiPeriod, now: Date): Record<ProjectKpiKey, KpiResult> {
  const today = getLocalDateString(AGENCY_LOCATION, now);
  const bugs = work.tasks.filter(isBug);
  const closed = completedIn(bugs, period);
  const { overdue, stuck } = openWork(bugs, now);
  // A post is judged once its publish day is over, so one still being worked on today isn't counted as late.
  const posts = work.posts.filter((p) => within(p.publishDate, period) && p.publishDate < today);
  const sprints = work.sprints.filter((s) => within(s.endDate, period));
  const sum = (key: "completed" | "total") => sprints.reduce((n, s) => n + s[key], 0);

  return {
    BUDGET: budgetUsed(work.budget, period, today),
    CONTENT_ON_TIME: rate(posts.filter((p) => p.readyOn !== null && p.readyOn <= p.publishDate).length, posts.length),
    SPRINT_DONE: rate(sum("completed"), sum("total")),
    BUG_OVERDUE: overdue,
    BUG_STUCK: stuck,
    BUG_REOPEN: rate(closed.filter((b) => b.task.revisionCount > 0).length, closed.length),
    BUG_FIX_TIME: { value: median(closed.map(cycleDays)), numerator: closed.length, denominator: closed.length },
  };
}
