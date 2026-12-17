// Date ranges for the Time Logs report: the quick options in the date filter, and how each one (or a custom range)
// becomes a from/to pair of calendar days. Pure and client-safe: the filter shows the same dates the server queries.
// Every date is a "YYYY-MM-DD" calendar day in the viewer's own timezone (see getTimeLogReport).

export const TIME_LOG_PRESETS = [
  { value: "day", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "This Week" },
  { value: "lastWeek", label: "Last Week" },
  { value: "last7", label: "Last 7 Days" },
  { value: "month", label: "This Month" },
  { value: "lastMonth", label: "Last Month" },
  { value: "last30", label: "Last 30 Days" },
] as const;

export type TimeLogPreset = (typeof TIME_LOG_PRESETS)[number]["value"];
export type TimeLogPeriod = TimeLogPreset | "custom";

/** The default when the URL names no period. */
export const DEFAULT_TIME_LOG_PERIOD: TimeLogPeriod = "month";

/** A period from the URL; anything unknown falls back to This Month. */
export function parseTimeLogPeriod(raw: string | null | undefined): TimeLogPeriod {
  if (raw === "custom") return "custom";
  return TIME_LOG_PRESETS.some((p) => p.value === raw) ? (raw as TimeLogPreset) : DEFAULT_TIME_LOG_PERIOD;
}

export function timeLogPeriodLabel(period: TimeLogPeriod): string {
  return TIME_LOG_PRESETS.find((p) => p.value === period)?.label ?? "Custom Range";
}

const isDay = (s: string | null | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

function shift(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week holding `day`. */
function mondayOf(day: string): string {
  const dow = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon = 0
  return shift(day, -dow);
}

function firstOfMonth(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

/**
 * The inclusive from/to days a period covers, given today's date. Week and month periods run up to today. A custom
 * range takes its own dates: one date alone is that single day, and dates given the wrong way round are swapped.
 * A custom range with no valid date falls back to This Month.
 */
export function timeLogRange(period: TimeLogPeriod, today: string, from?: string, to?: string): { from: string; to: string } {
  switch (period) {
    case "day":
      return { from: today, to: today };
    case "yesterday": {
      const y = shift(today, -1);
      return { from: y, to: y };
    }
    case "week":
      return { from: mondayOf(today), to: today };
    case "lastWeek": {
      const monday = shift(mondayOf(today), -7);
      return { from: monday, to: shift(monday, 6) };
    }
    case "last7":
      return { from: shift(today, -6), to: today };
    case "month":
      return { from: firstOfMonth(today), to: today };
    case "lastMonth": {
      const lastDay = shift(firstOfMonth(today), -1);
      return { from: firstOfMonth(lastDay), to: lastDay };
    }
    case "last30":
      return { from: shift(today, -29), to: today };
    case "custom": {
      const a = isDay(from) ? from : isDay(to) ? to : null;
      const b = isDay(to) ? to : a;
      if (!a || !b) return timeLogRange(DEFAULT_TIME_LOG_PERIOD, today);
      return a <= b ? { from: a, to: b } : { from: b, to: a };
    }
  }
}
