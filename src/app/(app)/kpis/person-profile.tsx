import Link from "next/link";
import { isBugKpi, type KpiDef } from "@/lib/kpi/catalog";
import type { KpiFigure, KpiFigures } from "@/lib/kpi/view";
import { change, plotValue, present } from "@/lib/kpi/present";
import { Sparkline } from "./kpi-tile";
import { initials } from "./person-avatar";

function Change({ kpi, history }: { kpi: KpiDef; history: (KpiFigure | undefined)[] }) {
  const c = history.length > 1 ? change(kpi, history[history.length - 1], history[history.length - 2]) : null;
  if (!c || c.direction === "same") return null;
  return (
    <span className={`whitespace-nowrap text-xs font-medium ${c.good ? "text-green-700" : "text-gs-red"}`}>
      <span aria-hidden>{c.direction === "up" ? "↑ " : "↓ "}</span>
      <span className="sr-only">{c.direction === "up" ? "Up " : "Down "}</span>
      {c.text}
    </span>
  );
}

const R = 42;
const ROUND = 2 * Math.PI * R;

/** A percentage as a ring, with a notch at the figure people are compared with. */
function Ring({ kpi, history, mark }: { kpi: KpiDef; history: (KpiFigure | undefined)[]; mark: number | null }) {
  const p = present(kpi, history[history.length - 1]);
  const value = plotValue(kpi, history[history.length - 1]);
  return (
    <div className="flex flex-col items-center text-center">
      <dt className="text-xs font-medium text-gs-gray">{kpi.name}</dt>
      <dd className="mt-2 flex flex-col items-center">
        <span className="relative block h-28 w-28">
          <svg aria-hidden viewBox="0 0 100 100" className="h-full w-full -rotate-90">
            <circle cx="50" cy="50" r={R} fill="none" strokeWidth="9" stroke="currentColor" className="text-gs-gray/15" />
            <circle
              cx="50"
              cy="50"
              r={R}
              fill="none"
              strokeWidth="9"
              stroke="currentColor"
              strokeLinecap={value ? "round" : "butt"}
              strokeDasharray={ROUND}
              strokeDashoffset={ROUND * (1 - (value ?? 0) / 100)}
              className={`transition-[stroke-dashoffset,color] duration-700 ease-out ${mark !== null && value !== null && (kpi.higherIsBetter ? value < mark : value > mark) ? "text-kpi-behind" : "text-kpi-ahead"}`}
            />
            {mark !== null && <line x1="85" x2="99" y1="50" y2="50" strokeWidth="2.5" stroke="currentColor" className="text-gs-black" transform={`rotate(${mark * 3.6} 50 50)`} />}
          </svg>
          <span className={`absolute inset-0 flex items-center justify-center font-heading text-2xl font-bold tracking-tight ${p.muted ? "text-gs-gray" : ""}`}>{p.value}</span>
        </span>
        <span className="mt-1.5 text-xs text-gs-gray">{p.basis}</span>
        <span className="flex min-h-4 items-center"><Change kpi={kpi} history={history} /></span>
      </dd>
    </div>
  );
}

/** Everything about one person or project: the percentages as rings, the rest with their recent trend, and bugs apart. */
export function PersonProfile({
  person,
  kpis,
  unit,
  reference,
  link,
  lead,
}: {
  person: { name: string; detail?: string; history: KpiFigures[] };
  kpis: KpiDef[];
  unit: "week" | "month";
  reference: { name: string; figures: KpiFigures } | null;
  link?: { href: string; label: string; title: string };
  /** Shown above the rings. */
  lead?: React.ReactNode;
}) {
  const history = (k: KpiDef) => person.history.map((h) => h[k.key]);
  const main = kpis.filter((k) => !isBugKpi(k));
  const bugs = kpis.filter(isBugKpi);
  const rates = main.filter((k) => k.kind === "rate");
  const marks = rates.map((k) => (reference ? plotValue(k, reference.figures[k.key]) : null));
  const row = (k: KpiDef) => {
    const figures = history(k);
    const p = present(k, figures[figures.length - 1]);
    return (
      <div key={k.key} className="grid grid-cols-[1fr_4.5rem_4.5rem] items-center gap-3 py-2.5">
        <dt className="min-w-0 text-sm">
          {k.name}
          <span className="block text-xs text-gs-gray">{p.basis}</span>
        </dt>
        <dd aria-hidden>
          <Sparkline values={figures.map((f) => plotValue(k, f))} alert={p.alert} />
        </dd>
        <dd className="text-right">
          <span className={`block whitespace-nowrap text-sm font-semibold ${p.alert ? "text-gs-red" : p.muted ? "text-gs-gray" : ""}`}>{p.value}</span>
          <Change kpi={k} history={figures} />
        </dd>
      </div>
    );
  };
  return (
    <div className="overflow-hidden rounded-2xl border border-gs-gray/15 bg-white">
      <div className="flex items-center gap-3 bg-gs-sidebar p-4 text-white">
        <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white font-heading text-base font-bold text-gs-black">
          {initials(person.name)}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-lg font-semibold" title={person.name}>{person.name}</h3>
          {person.detail && <p className="truncate text-sm text-white/70">{person.detail}</p>}
        </div>
        {link && (
          <Link href={link.href} aria-label={link.title} className="shrink-0 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-white/20">
            {link.label}
          </Link>
        )}
      </div>
      <div className="p-4">
        {lead && <div className="mb-4">{lead}</div>}
        <dl className="grid grid-cols-2 gap-2">
          {rates.map((k, i) => <Ring key={k.key} kpi={k} history={history(k)} mark={marks[i]} />)}
        </dl>
        <dl className="mt-3 divide-y divide-gs-gray/10 border-t border-gs-gray/10">
          {main.filter((k) => k.kind !== "rate").map(row)}
        </dl>
        {bugs.length > 0 && (
          <>
            <h4 className="mt-3 text-xs font-semibold uppercase tracking-wider text-gs-gray">Bugs</h4>
            <dl className="mt-1 divide-y divide-gs-gray/10 border-t border-gs-gray/10">{bugs.map(row)}</dl>
          </>
        )}
        <p className="mt-2 text-xs text-gs-gray">
          {`Arrows show the change since the previous ${unit}.`}
          {reference && marks.some((m) => m !== null) && ` The notch on each ring marks ${reference.name.replace(/^(All projects|This client)$/, (n) => n.toLowerCase())}.`}
        </p>
      </div>
    </div>
  );
}
