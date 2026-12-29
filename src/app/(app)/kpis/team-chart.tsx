"use client";

import { useState } from "react";

export type TeamMeasure = {
  key: string;
  name: string;
  /** Overdue and stuck work, where any at all needs attention. */
  alert: boolean;
  /** Bar length is measured against this: 100 for a percentage, otherwise the largest team. */
  max: number;
  rows: { id: string; name: string; value: number | null; text: string; basis: string }[];
};

/** Teams side by side on one KPI at a time, longest bar first. */
export function TeamChart({ measures }: { measures: TeamMeasure[] }) {
  const [key, setKey] = useState(measures[0].key);
  const m = measures.find((x) => x.key === key) ?? measures[0];
  return (
    <div>
      <div role="group" aria-label="KPI to compare" className="mt-3 flex flex-wrap gap-1.5">
        {measures.map((x) => (
          <button
            key={x.key}
            type="button"
            aria-pressed={x.key === m.key}
            onClick={() => setKey(x.key)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              x.key === m.key ? "border-gs-black bg-gs-black text-white" : "border-gs-gray/20 bg-white text-gs-black/80 hover:border-gs-gray/40"
            }`}
          >
            {x.name}
          </button>
        ))}
      </div>
      <ul className="mt-4 flex flex-col">
        {m.rows.map((r) => (
          <li key={r.id} className="grid grid-cols-[7.5rem_1fr] gap-3">
            <div className="min-w-0 py-2">
              <p className="truncate text-sm font-medium" title={r.name}>{r.name}</p>
              <p className="text-xs text-gs-gray">{r.basis}</p>
            </div>
            {/* The bar's share of the row leaves room for the figure at its tip. */}
            <div className="flex items-center gap-2 border-l border-gs-gray/25">
              {r.value !== null && r.value > 0 && (
                <span
                  aria-hidden
                  className={`h-4 rounded-r transition-[width] duration-300 ${m.alert ? "bg-gs-red" : "bg-kpi-1"}`}
                  style={{ width: `calc((100% - 4.5rem) * ${r.value / m.max})` }}
                />
              )}
              <span className={`whitespace-nowrap text-sm font-semibold ${r.value === null ? "pl-2 text-gs-gray" : r.value === 0 ? "pl-2" : ""}`}>{r.text}</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
