// How KPI figures read on screen: the wording, the change since the period before, and period names. Pure.

import { KPI_MIN_SAMPLE, type KpiDef } from "@/lib/kpi/catalog";
import type { KpiPeriod } from "@/lib/kpi/periods";
import type { KpiFigure } from "@/lib/kpi/view";
import { formatDate, MONTH_NAMES } from "@/lib/format";

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The figure as plotted (percent, days or a count), or null when there is none or it rests on too few tasks. */
export function plotValue(kpi: KpiDef, f: KpiFigure | undefined): number | null {
  if (!f) return null;
  if (kpi.kind === "count") return f.numerator;
  if (kpi.kind === "budget") return Math.round(f.value * 100);
  if (f.denominator < KPI_MIN_SAMPLE) return null;
  return kpi.kind === "rate" ? Math.round(f.value * 100) : Number(f.value.toFixed(1));
}

export function valueText(kpi: KpiDef, value: number): string {
  return kpi.kind === "rate" || kpi.kind === "budget" ? `${value}%` : kpi.kind === "days" ? plural(value, "day") : String(value);
}

/** The number, what it is based on, and whether it needs attention. */
export function present(kpi: KpiDef, f: KpiFigure | undefined): { value: string; basis: string; muted: boolean; alert: boolean } {
  if (!f) return { value: "—", basis: kpi.none, muted: true, alert: false };
  const v = plotValue(kpi, f);
  if (v === null) return { value: "—", basis: `Too few: ${plural(f.denominator, kpi.noun)}`, muted: true, alert: false };
  const basis =
    kpi.kind === "count"
      ? `of ${f.denominator} ${kpi.of ?? "open"}`
      : kpi.kind === "days"
        ? plural(f.denominator, kpi.noun)
        : `${f.numerator} of ${kpi.kind === "budget" ? plural(f.denominator, kpi.noun) : f.denominator}`;
  return { value: valueText(kpi, v), basis, muted: false, alert: (kpi.kind === "count" && v > 0) || (kpi.kind === "budget" && v > 100) };
}

export type KpiChange = { text: string; direction: "up" | "down" | "same"; good: boolean };

/** The change since the period before, or null when either side has no usable figure. A budget fills up by itself, so it has none. */
export function change(kpi: KpiDef, now: KpiFigure | undefined, before: KpiFigure | undefined): KpiChange | null {
  const a = plotValue(kpi, now);
  const b = plotValue(kpi, before);
  if (a === null || b === null || kpi.kind === "budget") return null;
  const diff = Number((a - b).toFixed(1));
  if (diff === 0) return { text: "No change", direction: "same", good: true };
  const size = Math.abs(diff);
  return {
    text: kpi.kind === "rate" ? plural(size, "pt") : kpi.kind === "days" ? plural(size, "day") : String(size),
    direction: diff > 0 ? "up" : "down",
    good: kpi.higherIsBetter ? diff > 0 : diff < 0,
  };
}

export const periodLabel = (p: KpiPeriod) =>
  p.type === "WEEK" ? `${formatDate(p.start)} to ${formatDate(p.end)}` : `${MONTH_NAMES[Number(p.start.slice(5, 7)) - 1]} ${p.start.slice(0, 4)}`;

/** Short name for a chart axis: "21 Dec" (the week's Monday) or "Dec". */
export const periodTick = (p: KpiPeriod) => {
  const month = MONTH_NAMES[Number(p.start.slice(5, 7)) - 1].slice(0, 3);
  return p.type === "WEEK" ? `${Number(p.start.slice(8))} ${month}` : month;
};
