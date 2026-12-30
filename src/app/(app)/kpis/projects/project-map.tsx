"use client";

import { useEffect, useRef, useState } from "react";
import type { AnyKpiKey, KpiDef } from "@/lib/kpi/catalog";
import { mapAxis, mapSpots } from "@/lib/kpi/people-map";
import { valueText } from "@/lib/kpi/present";
import { initials, TONES, type Tone } from "../person-avatar";

export type LaneMarker = { id: string; name: string; client: string; value: number; basis: string; tone: Tone };
export type Lane = { kpi: KpiDef; markers: LaneMarker[]; /** The line projects are compared with. */ mark: { text: string; value: number } | null };

const SIZE = 30;
const ROW = SIZE + 4;
const AXIS = 22;
const GAP = 10;

/** Every project on every KPI: a lane per KPI, each with its own scale. A line follows the selected project across them. */
export function ProjectMap({ lanes, selected, onSelect }: { lanes: Lane[]; selected: string; onSelect: (id: string) => void }) {
  const plot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  /** The group marker whose projects are listed: its KPI and one of its projects, as groups re-form with the width. */
  const [open, setOpen] = useState<{ kpi: AnyKpiKey; id: string } | null>(null);
  useEffect(() => {
    const el = plot.current;
    if (!el) return;
    const watch = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // A narrow screen has the KPI's name above its lane rather than beside it.
  const narrow = width < 560;
  const head = narrow ? 24 : 0;
  const side = narrow ? 0 : 152;
  const pad = SIZE / 2 + 4;

  const sized = lanes.map((lane) => {
    const axis = mapAxis(lane.kpi.kind, [...lane.markers.map((m) => m.value), ...(lane.mark ? [lane.mark.value] : [])]);
    const x = (v: number) => side + pad + ((v - axis.min) / (axis.max - axis.min)) * Math.max(0, width - side - 2 * pad);
    const { spots, rows } = mapSpots(lane.markers.map((m) => ({ id: m.id, x: x(m.value) })), SIZE + 3, 3, selected);
    return { ...lane, axis, x, spots, height: head + GAP + rows * ROW + AXIS };
  });
  const total = sized.reduce((sum, l) => sum + l.height, 0);
  const placed = sized.map((lane, i) => {
    const top = sized.slice(0, i).reduce((sum, l) => sum + l.height, 0);
    return { ...lane, top, at: (row: number) => top + head + GAP / 2 + row * ROW };
  });

  const path = placed.flatMap((l) => {
    const s = l.spots.find((spot) => spot.ids.length === 1 && spot.ids[0] === selected);
    return s ? [[s.x, l.at(s.row) + SIZE / 2]] : [];
  });
  const openLane = placed.find((l) => l.kpi.key === open?.kpi);
  const openSpot = openLane?.spots.find((s) => s.ids.length > 1 && s.ids.includes(open!.id));
  const listed = openSpot ? openLane!.markers.filter((m) => openSpot.ids.includes(m.id)).sort((a, b) => b.value - a.value) : [];

  return (
    <div>
      <div ref={plot} className={`relative ${width > 0 ? "" : "invisible"}`} style={{ height: total }}>
        {placed.map((l) => {
          const right = width - pad + 4;
          return (
            <div key={l.kpi.key} className="absolute inset-x-0 border-b border-gs-gray/10" style={{ top: l.top, height: l.height }}>
              <div className={`absolute text-sm ${narrow ? "left-0 top-1 flex items-baseline gap-2" : "left-0 top-1/2 w-36 -translate-y-1/2"}`} title={l.kpi.description}>
                <p className="font-medium">{l.kpi.name}</p>
                <p className="text-xs text-gs-gray">{l.mark?.text ?? (l.kpi.higherIsBetter ? "Higher is better" : "Lower is better")}</p>
              </div>
              {l.mark && (
                <div
                  aria-hidden
                  className="absolute bg-kpi-ahead/[0.06]"
                  style={{
                    top: head,
                    bottom: AXIS,
                    ...(l.kpi.higherIsBetter
                      ? { left: l.x(l.mark.value), width: Math.max(0, right - l.x(l.mark.value)) }
                      : { left: side + pad - 4, width: Math.max(0, l.x(l.mark.value) - side - pad + 4) }),
                  }}
                />
              )}
              {l.axis.ticks.map((t) => (
                <div key={t} aria-hidden>
                  <span className="absolute w-px bg-gs-gray/10" style={{ left: l.x(t), top: head, bottom: AXIS }} />
                  <span className="absolute bottom-1 -translate-x-1/2 text-[11px] tabular-nums text-gs-gray" style={{ left: l.x(t) }}>
                    {l.kpi.kind === "count" ? t : `${t}%`}
                  </span>
                </div>
              ))}
              {l.mark && <span aria-hidden className="absolute w-0.5 -translate-x-1/2 bg-gs-black" style={{ left: l.x(l.mark.value), top: head, bottom: AXIS }} />}
            </div>
          );
        })}
        {path.length > 1 && (
          <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full text-gs-black/35">
            <path d={`M${path.map((p) => p.join(" ")).join("L")}`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 4" />
          </svg>
        )}
        {placed.map((l) => (
          <ul key={l.kpi.key} aria-label={l.kpi.name}>
            {l.spots.map((s) => {
              const style = { left: s.x, top: l.at(s.row), width: SIZE, height: SIZE };
              if (s.ids.length > 1) {
                const list = l.markers.filter((m) => s.ids.includes(m.id));
                const tones = new Set(list.map((m) => m.tone));
                const border = tones.size > 1 ? "border-gs-gray/50" : list[0].tone === "ahead" ? "border-kpi-ahead" : list[0].tone === "behind" ? "border-kpi-behind" : "border-kpi-problem";
                const active = s === openSpot;
                return (
                  <li key={`group-${s.ids[0]}`}>
                    <button
                      type="button"
                      aria-expanded={active}
                      aria-label={`${s.ids.length} more projects on ${l.kpi.name}`}
                      onClick={() => setOpen(active ? null : { kpi: l.kpi.key, id: s.ids[0] })}
                      className={`absolute z-10 flex -translate-x-1/2 items-center justify-center rounded-lg border-2 bg-white text-[11px] font-semibold transition-colors hover:bg-gs-light ${border} ${active ? "ring-2 ring-gs-black ring-offset-1" : ""}`}
                      style={style}
                    >
                      {`+${s.ids.length}`}
                    </button>
                  </li>
                );
              }
              const m = l.markers.find((p) => p.id === s.ids[0])!;
              const active = m.id === selected;
              const edge = s.x < side + 110 ? "left-0" : s.x > width - 110 ? "right-0" : "left-1/2 -translate-x-1/2";
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    aria-pressed={active}
                    aria-label={`${m.name}, ${m.client}: ${valueText(l.kpi, m.value)}, ${m.basis}`}
                    onClick={() => onSelect(m.id)}
                    className="group absolute z-10 -translate-x-1/2 transition-[left,top] duration-500 ease-out hover:z-20 focus-visible:z-20"
                    style={style}
                  >
                    <span
                      aria-hidden
                      className={`flex h-full w-full items-center justify-center rounded-lg text-[11px] font-semibold ring-2 transition-transform group-hover:scale-110 ${TONES[m.tone]} ${
                        active ? "shadow-md ring-gs-black ring-offset-2" : "ring-white"
                      }`}
                    >
                      {initials(m.name)}
                    </span>
                    <span
                      aria-hidden
                      className={`pointer-events-none absolute bottom-full z-30 mb-2 hidden whitespace-nowrap rounded-lg bg-gs-sidebar px-3 py-2 text-left text-xs text-white shadow-lg group-hover:block group-focus-visible:block ${edge}`}
                    >
                      <span className="block text-sm font-semibold">{valueText(l.kpi, m.value)}</span>
                      <span className="block">{m.name}</span>
                      <span className="block text-white/70">{`${m.client} · ${m.basis}`}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ))}
      </div>
      {listed.length > 0 && (
        <div className="mt-3 rounded-xl bg-gs-light p-3">
          <p className="text-xs font-medium text-gs-gray">{`${openLane!.kpi.name}: ${listed.length} projects in this marker`}</p>
          <ul className="mt-2 flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
            {listed.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(null);
                    onSelect(m.id);
                  }}
                  className="flex items-center gap-2 rounded-lg border border-gs-gray/20 bg-white py-1 pl-1 pr-3 text-xs transition-colors hover:border-gs-black"
                >
                  <span aria-hidden className={`flex h-6 w-6 items-center justify-center rounded-md text-[10px] font-semibold ${TONES[m.tone]}`}>{initials(m.name)}</span>
                  {m.name}
                  <span className="font-semibold">{valueText(openLane!.kpi, m.value)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
