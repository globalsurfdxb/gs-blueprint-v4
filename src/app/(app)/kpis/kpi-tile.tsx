import type { KpiDef } from "@/lib/kpi/catalog";
import type { KpiFigure } from "@/lib/kpi/view";
import { change, plotValue, present } from "@/lib/kpi/present";

/** The last periods as a small line, the current one marked. Left out when the current figure or most of the others are
 * missing, since scattered fragments don't show a trend. */
export function Sparkline({ values, alert }: { values: (number | null)[]; alert: boolean }) {
  const known = values.filter((v): v is number => v !== null);
  const last = values[values.length - 1];
  if (last === null || known.length < 2 || known.length < values.length / 2) return <div className="h-9" />;
  const min = Math.min(...known);
  const span = Math.max(...known) - min || 1;
  const x = (i: number) => (i / (values.length - 1)) * 100;
  const y = (v: number) => (known.every((k) => k === min) ? 50 : 90 - ((v - min) / span) * 80);
  const d = values
    .map((v, i) => (v === null ? "" : `${i > 0 && values[i - 1] !== null ? "L" : "M"}${x(i)} ${y(v)}`))
    .join("");
  return (
    <div aria-hidden className="relative mr-1 h-9">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
        <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" className="text-gs-gray/35" />
      </svg>
      <span
        className={`absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white ${alert ? "bg-gs-red" : "bg-kpi-1"}`}
        style={{ left: "100%", top: `${y(last)}%` }}
      />
    </div>
  );
}

/** One headline KPI: the figure, its change since the period before, and its recent trend. */
export function KpiTile({ kpi, history, unit }: { kpi: KpiDef; history: (KpiFigure | undefined)[]; unit: "week" | "month" }) {
  const now = history[history.length - 1];
  const p = present(kpi, now);
  const c = history.length > 1 ? change(kpi, now, history[history.length - 2]) : null;
  return (
    <div className="flex flex-col rounded-2xl border border-gs-gray/10 bg-white p-4 shadow-sm" title={kpi.description}>
      <p className="text-[13px] font-medium text-gs-gray">{kpi.name}</p>
      <p className={`mt-2 font-heading text-3xl font-bold tracking-tight ${p.alert ? "text-gs-red" : ""}`}>{p.value}</p>
      <p className="mt-0.5 text-xs text-gs-gray">{p.basis}</p>
      <div className="mt-3">
        <Sparkline values={history.map((f) => plotValue(kpi, f))} alert={p.alert} />
      </div>
      <p className="mt-3 min-h-4 text-xs text-gs-gray">
        {c && c.direction === "same" && `Same as previous ${unit}`}
        {c && c.direction !== "same" && (
          <>
            <span className={`font-semibold ${c.good ? "text-green-700" : "text-gs-red"}`}>
              <span aria-hidden>{c.direction === "up" ? "↑ " : "↓ "}</span>
              <span className="sr-only">{c.direction === "up" ? "Up " : "Down "}</span>
              {c.text}
            </span>
            {` vs previous ${unit}`}
          </>
        )}
      </p>
    </div>
  );
}
