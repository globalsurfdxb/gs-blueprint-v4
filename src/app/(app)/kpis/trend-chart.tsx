"use client";

import { useState } from "react";

export type TrendPoint = { label: string; tick: string; values: (number | null)[]; basis: string[] };

// Fixed per series, and the same two colours mark these KPIs on the people cards.
const LINE = ["text-kpi-1", "text-kpi-2"];
const FILL = ["bg-kpi-1", "bg-kpi-2"];

/** Percentages over time, one line per series. Hover, tap or the arrow keys read out a period. */
export function TrendChart({ series, points }: { series: string[]; points: TrendPoint[] }) {
  const [active, setActive] = useState<number | null>(null);
  const known = points.flatMap((p) => p.values).filter((v): v is number => v !== null);
  if (points.length < 2 || known.length === 0) {
    return <p className="mt-4 text-sm text-gs-gray">The trend appears once there are figures for at least two periods.</p>;
  }

  // Starts at the quarter below the lowest figure, so differences between periods stay visible.
  const low = Math.min(75, Math.floor(Math.min(...known) / 25) * 25);
  const step = low === 75 ? 5 : low === 50 ? 10 : 25;
  const ticks = Array.from({ length: (100 - low) / step + 1 }, (_, i) => low + i * step);
  const last = points.length - 1;
  const x = (i: number) => (i / last) * 100;
  const y = (v: number) => 100 - ((v - low) / (100 - low)) * 100;
  const path = (s: number) =>
    points
      .map((p, i) => {
        const v = p.values[s];
        if (v === null) return "";
        return `${i > 0 && points[i - 1].values[s] !== null ? "L" : "M"}${x(i)} ${y(v)}`;
      })
      .join("");
  const alone = (s: number, i: number) => (points[i - 1]?.values[s] ?? null) === null && (points[i + 1]?.values[s] ?? null) === null;
  const nearest = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setActive(Math.min(last, Math.max(0, Math.round(((e.clientX - box.left) / box.width) * last))));
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const move = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!move) return;
    e.preventDefault();
    setActive((a) => Math.min(last, Math.max(0, (a ?? last) + move)));
  };
  const shown = active === null ? null : points[active];
  // At most six dates on the axis, always ending on the latest.
  const every = Math.ceil(points.length / 6);

  return (
    <div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gs-gray">
        {series.map((name, s) => (
          <li key={name} className="inline-flex items-center gap-2">
            <span aria-hidden className={`h-0.5 w-4 rounded-full ${FILL[s]}`} />
            {name}
          </li>
        ))}
      </ul>
      <div className="mt-5 pb-7 pl-10 pr-5">
        <div
          role="group"
          tabIndex={0}
          aria-label={`${series.join(" and ")} over time. Use the left and right arrow keys to read each period.`}
          className="relative h-56 xl:h-72 touch-pan-y rounded-sm outline-offset-8"
          onPointerMove={nearest}
          onPointerDown={nearest}
          onPointerLeave={() => setActive(null)}
          onFocus={() => setActive((a) => a ?? last)}
          onBlur={() => setActive(null)}
          onKeyDown={onKeyDown}
        >
          {ticks.map((t) => (
            <div key={t} aria-hidden className="absolute inset-x-0 border-t border-gs-gray/15" style={{ top: `${y(t)}%` }}>
              <span className="absolute -left-10 w-8 -translate-y-1/2 text-right text-[11px] tabular-nums text-gs-gray">{`${t}%`}</span>
            </div>
          ))}
          {active !== null && <div aria-hidden className="absolute inset-y-0 w-px bg-gs-gray/40" style={{ left: `${x(active)}%` }} />}
          <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
            {series.map((name, s) => (
              <path key={name} d={path(s)} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" className={LINE[s]} />
            ))}
          </svg>
          {series.map((name, s) =>
            points.map((p, i) => {
              const v = p.values[s];
              if (v === null || !(i === (active ?? last) || alone(s, i))) return null;
              return (
                <span
                  key={`${name}-${i}`}
                  aria-hidden
                  className={`absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white ${FILL[s]}`}
                  style={{ left: `${x(i)}%`, top: `${y(v)}%` }}
                />
              );
            }),
          )}
          {points.map((p, i) =>
            (last - i) % every === 0 ? (
              <span key={p.label} aria-hidden className="absolute top-full mt-2 -translate-x-1/2 whitespace-nowrap text-[11px] text-gs-gray" style={{ left: `${x(i)}%` }}>
                {p.tick}
              </span>
            ) : null,
          )}
          {shown && active !== null && (
            <div
              role="status"
              className="pointer-events-none absolute top-0 z-10 w-52 rounded-xl border border-gs-gray/15 bg-white p-3 text-xs shadow-lg"
              style={x(active) > 50 ? { right: `calc(${100 - x(active)}% + 12px)` } : { left: `calc(${x(active)}% + 12px)` }}
            >
              <p className="text-gs-gray">{shown.label}</p>
              {series.map((name, s) => (
                <div key={name} className="mt-2 flex items-start gap-2">
                  <span aria-hidden className={`mt-2 h-0.5 w-3 shrink-0 rounded-full ${FILL[s]}`} />
                  <p>
                    <span className="text-sm font-semibold">{shown.values[s] === null ? "—" : `${shown.values[s]}%`}</span>
                    <span className="block text-gs-gray">{name}</span>
                    <span className="block text-gs-gray">{shown.basis[s]}</span>
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
