// The KPI catalogue: the single place each KPI is defined, so the nightly job, the KPI page and the wording can't
// disagree. Pure data, safe to import anywhere. The formulas themselves are in calculate.ts, one per key.

export const KPI_KEYS = ["ON_TIME", "OVERDUE", "FIRST_PASS", "CYCLE_TIME", "STUCK"] as const;
export type KpiKey = (typeof KPI_KEYS)[number];

export type KpiDef = {
  key: KpiKey;
  name: string;
  /** How it is worked out, in plain words, shown on the KPI page. */
  description: string;
  /** rate: numerator ÷ denominator. count: how many of the open tasks. days: a median. */
  kind: "rate" | "count" | "days";
  /** Measured from the open tasks at the moment of the snapshot, so it can't be worked out for a past period. */
  pointInTime: boolean;
};

export const KPI_CATALOG: KpiDef[] = [
  {
    key: "ON_TIME",
    name: "On-time delivery",
    description: "Completed tasks that were finished by the end of their due date. Bugs are not counted.",
    kind: "rate",
    pointInTime: false,
  },
  {
    key: "FIRST_PASS",
    name: "First-pass approval",
    description: "Completed tasks approved without being sent back for changes. Bugs are not counted.",
    kind: "rate",
    pointInTime: false,
  },
  {
    key: "CYCLE_TIME",
    name: "Cycle time",
    description: "The typical (median) number of days from creating a task to completing it.",
    kind: "days",
    pointInTime: false,
  },
  {
    key: "OVERDUE",
    name: "Overdue work",
    description: "Open tasks past their due date when the figures were last updated. Tasks on hold are not counted.",
    kind: "count",
    pointInTime: true,
  },
  {
    key: "STUCK",
    name: "Stuck work",
    description: "Tasks in progress or in review with no changes, comments or logged time for more than 3 days when the figures were last updated.",
    kind: "count",
    pointInTime: true,
  },
];

/** A rate or median based on fewer tasks than this is shown as "not enough data", so a small sample can't swing it. */
export const KPI_MIN_SAMPLE = 5;
