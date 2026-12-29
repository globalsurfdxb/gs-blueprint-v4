"use client";

import { useEffect, useRef, useState } from "react";
import type { KpiDef } from "@/lib/kpi/catalog";
import { mapAxis, mapSpots, type Spot } from "@/lib/kpi/people-map";
import { valueText } from "@/lib/kpi/present";
import { PersonAvatar, type Tone } from "./person-avatar";

export type Marker = {
  id: string;
  name: string;
  team: string;
  value: number;
  /** The figure of the period before, drawn as a trail for the selected person. */
  before: number | null;
  tone: Tone;
  basis: string;
  change: { text: string; good: boolean; up: boolean } | null;
};

/** Beyond this many people the markers get smaller. */
const CROWD = 30;

/** Everyone placed along one KPI's scale, a lane per team. Markers glide to their new place when the KPI changes. */
export function PeopleMap({
  kpi,
  markers,
  teamFigures,
  mark,
  selected,
  onSelect,
  unit,
}: {
  kpi: KpiDef;
  markers: Marker[];
  /** Each team's own figure as text, shown under its name. */
  teamFigures: Map<string, string>;
  /** The figure everyone is compared with. */
  mark: { name: string; value: number } | null;
  selected: string;
  onSelect: (id: string) => void;
  unit: "week" | "month";
}) {
  const plot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  /** The group marker whose people are listed, by one of its people: groups re-form when the width or KPI changes. */
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const el = plot.current;
    if (!el) return;
    const watch = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const lanes = [...new Set(markers.map((m) => m.team))].sort((a, b) => a.localeCompare(b));
  // One team leaves enough room to write the names under the markers.
  const named = lanes.length === 1 && markers.length <= 12;
  const size = markers.length > CROWD ? 30 : 36;
  const box = named ? 112 : size + 3;
  const rowHeight = named ? 62 : size + 4;
  const pad = box / 2;

  const axis = mapAxis(kpi.kind, [...markers.map((m) => m.value), ...(mark ? [mark.value] : [])]);
  const fraction = (v: number) => (v - axis.min) / (axis.max - axis.min);
  const x = (v: number) => pad + fraction(v) * Math.max(0, width - 2 * pad);
  const higherIsBetter = kpi.kind === "rate";
  const ready = width > 0;

  const placed = lanes.map((team) => {
    const people = markers.filter((m) => m.team === team).sort((a, b) => a.value - b.value || a.name.localeCompare(b.name));
    const { spots, rows } = mapSpots(people.map((m) => ({ id: m.id, x: x(m.value) })), box, lanes.length === 1 ? 5 : 3, selected);
    const groups = spots.filter((s) => s.ids.length > 1);
    const members = (s: Spot) => people.filter((m) => s.ids.includes(m.id));
    const opened = groups.find((g) => open !== null && g.ids.includes(open));
    return { team, people, spots, rows, groups, members, opened };
  });

  return (
    <div>
      {/* The comparison figure, sitting on top of its line. */}
      <div className="flex">
        <div className="hidden w-32 shrink-0 sm:block" />
        <div ref={plot} className={`relative min-w-0 flex-1 ${mark ? "h-8" : ""}`}>
          {mark && ready && (
            <span
              className="absolute bottom-0 whitespace-nowrap rounded-full bg-gs-black px-2.5 py-1 text-xs font-medium text-white transition-[left] duration-500"
              style={{ left: x(mark.value), transform: `translateX(-${fraction(mark.value) * 100}%)` }}
            >
              {`${mark.name}: ${valueText(kpi, mark.value)}`}
            </span>
          )}
        </div>
      </div>

      <div className={ready ? "" : "invisible"}>
        {placed.map(({ team, people, spots, rows, groups, members, opened }) => {
          return (
            <div key={team} className="border-b border-gs-gray/10 last:border-b-0">
              <div className="relative flex">
                <div className="absolute left-0 top-1.5 z-10 flex shrink-0 gap-1.5 self-center pr-3 text-xs sm:static sm:block sm:w-32 sm:text-sm">
                  <p className="truncate font-medium" title={team}>{team}</p>
                  {teamFigures.get(team) && <p className="whitespace-nowrap text-xs text-gs-gray">{`Team ${teamFigures.get(team)}`}</p>}
                </div>
                <div className="relative min-w-0 flex-1 pt-6 sm:pt-0">
                  {/* A light wash on the better side of the comparison line. */}
                  {mark && (
                    <div
                      aria-hidden
                      className="absolute inset-y-0 bg-kpi-ahead/[0.06] transition-[left,right] duration-500"
                      style={higherIsBetter ? { left: x(mark.value), right: 0 } : { left: 0, right: width - x(mark.value) }}
                    />
                  )}
                  {axis.ticks.map((t) => (
                    <div key={t} aria-hidden className="absolute inset-y-0 w-px bg-gs-gray/10" style={{ left: x(t) }} />
                  ))}
                  {mark && (
                    <div aria-hidden className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-gs-black transition-[left] duration-500" style={{ left: x(mark.value) }} />
                  )}
                  <ul className="relative my-2 transition-[height] duration-500" style={{ height: rows * rowHeight }}>
                    {spots.filter((s) => s.ids.length === 1).map((spot) => {
                      const m = people.find((p) => p.id === spot.ids[0])!;
                      const left = spot.x;
                      const top = spot.row * rowHeight + 2;
                      const active = m.id === selected;
                      // A figure off the scale has its trail run to the edge, without a marker at the end.
                      const offScale = m.before !== null && (m.before < axis.min || m.before > axis.max);
                      const trail = !active || m.before === null || m.before === m.value ? null : !offScale ? x(m.before) : m.before < axis.min ? 0 : width;
                      const side = left < 90 ? "left-0" : left > width - 90 ? "right-0" : "left-1/2 -translate-x-1/2";
                      return (
                        <li key={m.id}>
                          {trail !== null && (
                            <span aria-hidden className="absolute" style={{ left: Math.min(trail, left), width: Math.abs(left - trail), top: top + size / 2 }}>
                              <span className="absolute inset-x-0 border-t-2 border-dashed border-gs-black/40" />
                              {!offScale && (
                                <span
                                  className="absolute h-3 w-3 -translate-x-1/2 -translate-y-[5px] rounded-full border-2 border-gs-black/50 bg-white"
                                  style={{ left: trail < left ? 0 : "100%" }}
                                />
                              )}
                            </span>
                          )}
                          <button
                            type="button"
                            aria-pressed={active}
                            aria-label={`${m.name}, ${valueText(kpi, m.value)}, ${m.basis}`}
                            onClick={() => onSelect(m.id)}
                            className="group absolute z-10 flex -translate-x-1/2 flex-col items-center transition-[left,top] duration-500 ease-out hover:z-20 focus-visible:z-20"
                            style={{ left, top }}
                          >
                            <PersonAvatar
                              name={m.name}
                              tone={m.tone}
                              className={`${size === 36 ? "h-9 w-9 text-xs" : "h-[30px] w-[30px] text-[11px]"} ring-2 group-hover:scale-110 ${
                                active ? "shadow-md ring-gs-black ring-offset-2" : "ring-white"
                              }`}
                            />
                            {named && <span className="mt-1 max-w-[6.75rem] truncate rounded bg-white/80 px-1 text-xs">{m.name}</span>}
                            <span
                              aria-hidden
                              className={`pointer-events-none absolute bottom-full z-30 mb-2 hidden whitespace-nowrap rounded-lg bg-gs-sidebar px-3 py-2 text-left text-xs text-white shadow-lg group-hover:block group-focus-visible:block ${side}`}
                            >
                              <span className="block text-sm font-semibold">{valueText(kpi, m.value)}</span>
                              <span className="block">{m.name}</span>
                              <span className="block text-white/70">
                                {m.basis}
                                {m.change && ` · ${m.change.up ? "up" : "down"} ${m.change.text}`}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                    {groups.map((g) => {
                      const list = members(g);
                      const tones = new Set(list.map((m) => m.tone));
                      const from = valueText(kpi, list[0].value);
                      const to = valueText(kpi, list[list.length - 1].value);
                      return (
                        <li key={`group-${g.ids[0]}`}>
                          <button
                            type="button"
                            aria-expanded={g === opened}
                            aria-label={`${list.length} more people in ${team}, ${from === to ? from : `${from} to ${to}`}`}
                            onClick={() => setOpen(g === opened ? null : g.ids[0])}
                            className={`absolute z-10 flex -translate-x-1/2 items-center justify-center rounded-full border-2 bg-white font-semibold transition-colors hover:bg-gs-light ${
                              tones.size > 1 ? "border-gs-gray/50" : list[0].tone === "ahead" ? "border-kpi-ahead" : list[0].tone === "behind" ? "border-kpi-behind" : "border-kpi-problem"
                            } ${size === 36 ? "h-9 w-9 text-xs" : "h-[30px] w-[30px] text-[11px]"} ${g === opened ? "ring-2 ring-gs-black ring-offset-1" : ""}`}
                            style={{ left: g.x, top: g.row * rowHeight + 2 }}
                          >
                            {`+${list.length}`}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
              {opened && (
                <ul aria-label={`More people in ${team}`} className="mb-3 flex max-h-44 flex-wrap gap-1.5 overflow-y-auto rounded-xl bg-gs-light p-3 sm:ml-32">
                  {members(opened).map((m) => (
                    <li key={m.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(null);
                          onSelect(m.id);
                        }}
                        className="flex items-center gap-2 rounded-full border border-gs-gray/20 bg-white py-1 pl-1 pr-3 text-xs transition-colors hover:border-gs-black"
                      >
                        <PersonAvatar name={m.name} tone={m.tone} className="h-6 w-6 text-[10px]" />
                        {m.name}
                        <span className="font-semibold">{valueText(kpi, m.value)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex border-t border-gs-gray/20">
        <div className="hidden w-32 shrink-0 sm:block" />
        <div aria-hidden className="relative h-6 min-w-0 flex-1 text-xs tabular-nums text-gs-gray">
          {ready &&
            axis.ticks.map((t) => (
              <span key={t} className="absolute top-1.5 -translate-x-1/2" style={{ left: x(t) }}>
                {kpi.kind === "rate" ? `${t}%` : t}
              </span>
            ))}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-gs-gray sm:pl-32">
        {mark ? (
          <>
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-kpi-ahead" />
              {`${valueText(kpi, mark.value)} or better`}
            </span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-kpi-behind" />
              {`Behind ${valueText(kpi, mark.value)}`}
            </span>
          </>
        ) : null}
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-2.5 rounded-full border-2 border-gs-black/50" />
          {`Where the selected person was the previous ${unit}`}
        </span>
        {placed.some((l) => l.groups.length > 0) && <span>Select a + marker to list the people in it</span>}
        <span>{higherIsBetter ? "Further right is better →" : "← Further left is better"}</span>
      </div>
    </div>
  );
}
