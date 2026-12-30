// The KPI catalogue: the single place each KPI is defined, so the nightly job, the KPI page and the wording can't
// disagree. Pure data, safe to import anywhere. The formulas themselves are in calculate.ts, one per key.

// Planned work only: bugs have KPIs of their own, below. A KPI whose meaning changes gets a new key, so figures worked out
// the old way are never mixed with the new ones (cycle time was CYCLE_TIME while it still included bugs).
export const KPI_KEYS = ["ON_TIME", "OVERDUE", "FIRST_PASS", "TASK_CYCLE_TIME", "STUCK"] as const;
export type KpiKey = (typeof KPI_KEYS)[number];
/** Shown on the Projects and clients page. The ones a team can have are compared between teams too, and the bug ones are
 * also measured per person. */
export const PROJECT_KPI_KEYS = ["BUDGET", "CONTENT_ON_TIME", "SPRINT_DONE", "BUG_OVERDUE", "BUG_STUCK", "BUG_REOPEN", "BUG_FIX_TIME"] as const;
export type ProjectKpiKey = (typeof PROJECT_KPI_KEYS)[number];
export type AnyKpiKey = KpiKey | ProjectKpiKey;

export type KpiDef<K extends AnyKpiKey = AnyKpiKey> = {
  key: K;
  name: string;
  /** How it is worked out, in plain words, shown on the KPI page. */
  description: string;
  /** rate: numerator ÷ denominator. count: how many of the open tasks. days: a median. budget: hours used ÷ hours allowed. */
  kind: "rate" | "count" | "days" | "budget";
  /** What it counts, and what to say when there is nothing to measure. */
  noun: string;
  none: string;
  /** What a count is out of, when that isn't the open tasks. */
  of?: string;
  higherIsBetter: boolean;
  /** Measured from the open tasks at the moment of the snapshot, so it can't be worked out for a past period. */
  pointInTime: boolean;
};

export const KPI_CATALOG: KpiDef<KpiKey>[] = [
  {
    key: "ON_TIME",
    name: "On-time delivery",
    description: "Completed tasks that were finished by the end of their due date. Bugs are not counted.",
    kind: "rate",
    noun: "task",
    none: "No completed tasks",
    higherIsBetter: true,
    pointInTime: false,
  },
  {
    key: "FIRST_PASS",
    name: "First-pass approval",
    description: "Completed tasks approved without being sent back for changes. Bugs are not counted.",
    kind: "rate",
    noun: "task",
    none: "No completed tasks",
    higherIsBetter: true,
    pointInTime: false,
  },
  {
    key: "TASK_CYCLE_TIME",
    name: "Cycle time",
    description: "The typical (median) number of days from creating a task to completing it. Bugs are not counted.",
    kind: "days",
    noun: "task",
    none: "No completed tasks",
    higherIsBetter: false,
    pointInTime: false,
  },
  {
    key: "OVERDUE",
    name: "Overdue work",
    description: "Open tasks past their due date when the figures were last updated. Tasks on hold and bugs are not counted.",
    kind: "count",
    noun: "task",
    none: "No open tasks",
    higherIsBetter: false,
    pointInTime: true,
  },
  {
    key: "STUCK",
    name: "Stuck work",
    description: "Tasks in progress or in review with no changes, comments or logged time for more than 3 days when the figures were last updated. Bugs are not counted.",
    kind: "count",
    noun: "task",
    none: "No open tasks",
    higherIsBetter: false,
    pointInTime: true,
  },
];

export const PROJECT_KPI_CATALOG: KpiDef<ProjectKpiKey>[] = [
  {
    key: "BUDGET",
    name: "Budget used",
    description:
      "Hours logged on the project compared with its allocated hours. Monthly hours start again on the 1st; one-time hours count from the start of the project. Running timers count once stopped.",
    kind: "budget",
    noun: "hour",
    none: "No hours budget",
    higherIsBetter: false,
    pointInTime: false,
  },
  {
    key: "CONTENT_ON_TIME",
    name: "Content on time",
    description:
      "Content Calendar posts with final approval by the end of their publish date. A post counts once that day is over. Urgent requests are not counted.",
    kind: "rate",
    noun: "post",
    none: "No posts due",
    higherIsBetter: true,
    pointInTime: false,
  },
  {
    key: "SPRINT_DONE",
    name: "Sprint completion",
    description:
      "Tasks completed by the sprint's end date, out of all tasks in the sprint when it ended. Bugs and sprints that were never started are not counted.",
    kind: "rate",
    noun: "task",
    none: "No sprints ended",
    higherIsBetter: true,
    pointInTime: false,
  },
  {
    key: "BUG_OVERDUE",
    name: "Overdue bugs",
    description:
      "Open bugs past their due date when the figures were last updated. A bug reported without a due date is due with its bug sprint, or after 7 days. Bugs on hold are not counted.",
    kind: "count",
    noun: "bug",
    none: "No open bugs",
    higherIsBetter: false,
    pointInTime: true,
  },
  {
    key: "BUG_STUCK",
    name: "Stuck bugs",
    description: "Bugs being fixed or tested with no changes, comments or logged time for more than 3 days when the figures were last updated.",
    kind: "count",
    noun: "bug",
    none: "No open bugs",
    higherIsBetter: false,
    pointInTime: true,
  },
  {
    key: "BUG_REOPEN",
    name: "Bugs reopened",
    description: "Closed bugs that were sent back at least once after a fix.",
    kind: "rate",
    noun: "bug",
    none: "No bugs closed",
    higherIsBetter: false,
    pointInTime: false,
  },
  {
    key: "BUG_FIX_TIME",
    name: "Bug fix time",
    description: "The typical (median) number of days from reporting a bug to closing it.",
    kind: "days",
    noun: "bug",
    none: "No bugs closed",
    higherIsBetter: false,
    pointInTime: false,
  },
];

/** Bugs on their own, for people, teams and projects alike. */
export const isBugKpi = (k: KpiDef) => k.noun === "bug";
export const BUG_KPIS = PROJECT_KPI_CATALOG.filter(isBugKpi);

/** A project that has used this share of its budget needs watching, as on the dashboard. */
export const BUDGET_WARNING = 80;

/** A rate or median based on fewer tasks than this is shown as "not enough data", so a small sample can't swing it. */
export const KPI_MIN_SAMPLE = 5;
