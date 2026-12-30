import { addDays } from "@/lib/timezone";

// The calendar weeks (Monday to Sunday) and months KPIs are measured over. Every date is a YYYY-MM-DD calendar day.

/** The agency's calendar: which week or month "today" falls in. */
export const AGENCY_LOCATION = "DUBAI";

export type KpiPeriodType = "WEEK" | "MONTH";
export type KpiPeriod = { type: KpiPeriodType; start: string; end: string };

/** The week or month that holds `day`. */
export function periodOf(type: KpiPeriodType, day: string): KpiPeriod {
  if (type === "WEEK") {
    const mondayOffset = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
    const start = addDays(day, -mondayOffset);
    return { type, start, end: addDays(start, 6) };
  }
  const [y, m] = day.split("-").map(Number);
  return {
    type,
    start: `${day.slice(0, 7)}-01`,
    end: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10),
  };
}

/** Every period of this type from the one holding `from` to the one holding `to`, oldest first. */
export function periodsBetween(type: KpiPeriodType, from: string, to: string): KpiPeriod[] {
  const out: KpiPeriod[] = [];
  for (let p = periodOf(type, from); p.start <= to; p = periodOf(type, addDays(p.end, 1))) out.push(p);
  return out;
}
