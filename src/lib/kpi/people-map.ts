// Where people sit on the KPI page's people map. Pure.

import type { KpiDef } from "@/lib/kpi/catalog";

const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000];

/** The scale for a set of figures. Percentages zoom in on the range people are in; days and counts start at 0. */
export function mapAxis(kind: KpiDef["kind"], values: number[]): { min: number; max: number; ticks: number[] } {
  const low = kind === "rate" ? Math.min(100, ...values) : 0;
  const high = Math.max(low, ...values);
  const step = STEPS.find((s) => (kind !== "rate" || s >= 5) && (high - low) / s <= 5) ?? high;
  let min = Math.floor(low / step) * step;
  let max = Math.ceil(high / step) * step;
  if (min === max) {
    if (kind === "rate" && max >= 100) min = max - step;
    else max = min + step;
  }
  return { min, max, ticks: Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + i * step) };
}

/** One marker on the map: a single person, or several gathered into one. */
export type Spot = { ids: string[]; x: number; row: number };

/**
 * Puts markers that would touch on separate rows, and never uses more than `maxRows`, so a team's lane stays the same
 * height however many people it has. When they don't all fit, the last row holds the rest gathered into group markers.
 * `first` (the selected person) is placed before anyone else, so they always keep their own marker.
 */
export function mapSpots(items: { id: string; x: number }[], width: number, maxRows: number, first?: string): { spots: Spot[]; rows: number } {
  const queue = [...items].sort((a, b) => Number(b.id === first) - Number(a.id === first) || a.x - b.x);
  const place = (rows: number) => {
    const spots: Spot[] = [];
    const over: { id: string; x: number }[] = [];
    for (const { id, x } of queue) {
      let row = 0;
      while (row < rows && spots.some((s) => s.row === row && Math.abs(s.x - x) < width)) row++;
      if (row < rows) spots.push({ ids: [id], x, row });
      else over.push({ id, x });
    }
    return { spots, over };
  };

  const all = place(maxRows);
  if (all.over.length === 0) return { spots: all.spots, rows: Math.max(0, ...all.spots.map((s) => s.row)) + 1 };

  const { spots, over } = place(maxRows - 1);
  let groups = over.sort((a, b) => a.x - b.x).map((o) => ({ ids: [o.id], x: o.x }));
  // Neighbours that touch become one, at the average of their people, until none do.
  for (let i = 0; i < groups.length - 1; ) {
    const [a, b] = [groups[i], groups[i + 1]];
    if (b.x - a.x >= width) {
      i++;
      continue;
    }
    const n = a.ids.length + b.ids.length;
    const joined = { ids: [...a.ids, ...b.ids], x: (a.x * a.ids.length + b.x * b.ids.length) / n };
    groups = [...groups.slice(0, i), joined, ...groups.slice(i + 2)];
    i = Math.max(0, i - 1);
  }
  return { spots: [...spots, ...groups.map((g) => ({ ...g, row: maxRows - 1 }))], rows: maxRows };
}
