"use client";

import { useRef, useState } from "react";
import { type AnyKpiKey, BUG_KPIS, isBugKpi, KPI_CATALOG, KPI_MIN_SAMPLE, type KpiDef } from "@/lib/kpi/catalog";
import type { KpiFigures } from "@/lib/kpi/view";
import { change, plotValue, present, valueText } from "@/lib/kpi/present";
import { Select } from "@/components/select";
import { PeopleMap, type Marker } from "./people-map";
import { PersonAvatar, type Tone } from "./person-avatar";
import { PersonProfile } from "./person-profile";

/** `history` runs up to and including the period on screen, oldest first. */
export type Person = { id: string; name: string; detail?: string; history: KpiFigures[] };

const NO_TEAM = "No team";

/** Lists under the map show this many people until they are unfolded. */
const TRAY = 12;

/** One person on one KPI: their figure, the one before it, and how far they moved (positive = better). */
function standing(kpi: KpiDef, person: Person) {
  const now = person.history[person.history.length - 1]?.[kpi.key];
  const before = person.history[person.history.length - 2]?.[kpi.key];
  const value = plotValue(kpi, now);
  const previous = plotValue(kpi, before);
  const moved = value === null || previous === null ? 0 : kpi.higherIsBetter ? value - previous : previous - value;
  return { person, value, previous, moved, basis: present(kpi, now).basis, change: change(kpi, now, before) };
}
type Standing = ReturnType<typeof standing>;

/** Who moved the most, one way or the other. Selecting it opens that person. */
function Mover({ title, mover, none, onSelect }: { title: string; mover: Standing | undefined; none: string; onSelect: (id: string) => void }) {
  const box = "flex flex-col items-start rounded-xl bg-gs-light p-4 text-left";
  if (!mover) {
    return (
      <div className={box}>
        <p className="text-xs font-medium text-gs-gray">{title}</p>
        <p className="mt-2 text-sm text-gs-gray">{none}</p>
      </div>
    );
  }
  const c = mover.change!;
  return (
    <button type="button" onClick={() => onSelect(mover.person.id)} className={`${box} transition hover:-translate-y-0.5 hover:shadow-md`}>
      <span className="block text-xs font-medium text-gs-gray">{title}</span>
      <span className="mt-2 flex max-w-full items-center gap-2.5">
        <PersonAvatar name={mover.person.name} tone="none" className="h-9 w-9 text-xs" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{mover.person.name}</span>
          <span className={`block text-xs font-medium ${c.good ? "text-green-700" : "text-gs-red"}`}>
            <span aria-hidden>{c.direction === "up" ? "↑ " : "↓ "}</span>
            <span className="sr-only">{c.direction === "up" ? "Up " : "Down "}</span>
            {c.text}
          </span>
        </span>
      </span>
    </button>
  );
}

/** Where everyone stands on one KPI at a time, who moved most, and the full figures of whoever is selected. */
export function PeopleView({
  people,
  keys,
  unit,
  reference,
  teams,
}: {
  people: Person[];
  /** The KPIs this period has. The bug ones are only there when someone works on bugs. */
  keys: AnyKpiKey[];
  unit: "week" | "month";
  /** The team or agency figure people are compared with. */
  reference: { name: string; figures: KpiFigures } | null;
  /** The teams' own figures, when the viewer has them. */
  teams: { name: string; figures: KpiFigures }[];
}) {
  const kpis: KpiDef[] = [...KPI_CATALOG, ...BUG_KPIS].filter((k) => keys.includes(k.key));
  const [key, setKey] = useState<AnyKpiKey>(kpis[0].key);
  const [picked, setPicked] = useState<string | null>(null);
  /** The lists under the map that show everyone, by title. */
  const [unfolded, setUnfolded] = useState<string[]>([]);
  const profile = useRef<HTMLElement>(null);

  const kpi = kpis.find((k) => k.key === key) ?? kpis[0];
  const count = kpi.kind === "count";
  // A count for a whole team can't be compared with one person's, so only percentages and days get a comparison.
  const markValue = reference && !count ? plotValue(kpi, reference.figures[kpi.key]) : null;
  const mark = reference && markValue !== null ? { name: reference.name, value: markValue } : null;

  // On a bug KPI, only those who have bugs: for everyone else it says nothing.
  const figuresOf = (p: Person) => p.history[p.history.length - 1] ?? {};
  const all = people.filter((p) => !isBugKpi(kpi) || figuresOf(p)[kpi.key]).map((p) => standing(kpi, p));
  // People with nothing to place are listed under the map.
  const placed = all.filter((s): s is Standing & { value: number } => s.value !== null && (!count || s.value > 0));
  const clear = count ? all.filter((s) => s.value === 0) : [];
  const missing = all.filter((s) => s.value === null);

  const meets = (v: number) => mark === null || (kpi.higherIsBetter ? v >= mark.value : v <= mark.value);
  const tone = (v: number): Tone => (count ? "problem" : meets(v) ? "ahead" : "behind");
  const markers: Marker[] = placed.map((s) => ({
    id: s.person.id,
    name: s.person.name,
    team: s.person.detail ?? NO_TEAM,
    value: s.value,
    before: s.previous,
    tone: tone(s.value),
    basis: s.basis,
    change: s.change && s.change.direction !== "same" ? { text: s.change.text, good: s.change.good, up: s.change.direction === "up" } : null,
  }));

  const movers = [...all].sort((a, b) => b.moved - a.moved);
  const best = movers[0]?.moved > 0 ? movers[0] : undefined;
  const worst = movers[movers.length - 1]?.moved < 0 ? movers[movers.length - 1] : undefined;
  const current = people.find((p) => p.id === picked) ?? best?.person ?? placed[0]?.person ?? people[0];

  const select = (id: string) => {
    setPicked(id);
    // Beside the map on a wide screen, below it on a narrow one, where it would otherwise change out of sight.
    if (!window.matchMedia("(min-width: 80rem)").matches) profile.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const teamFigures = new Map(
    teams.flatMap((t) => {
      const v = plotValue(kpi, t.figures[kpi.key]);
      return v === null ? [] : [[t.name, valueText(kpi, v)] as const];
    }),
  );

  const summary = count
    ? { title: `People with ${kpi.name.toLowerCase()}`, big: placed.length, of: placed.length + clear.length }
    : mark
      ? { title: `People at ${valueText(kpi, mark.value)} or better`, big: placed.filter((s) => meets(s.value)).length, of: placed.length }
      : { title: "People with a figure", big: placed.length, of: all.length };

  const tray = (title: string, list: Standing[]) =>
    list.length > 0 && (
      <div className="mt-5">
        <p className="text-xs text-gs-gray">{`${title} (${list.length})`}</p>
        <ul className="mt-2 flex flex-wrap gap-2">
          {(unfolded.includes(title) ? list : list.slice(0, TRAY)).map(({ person }) => (
            <li key={person.id}>
              <button
                type="button"
                aria-pressed={person.id === current.id}
                onClick={() => select(person.id)}
                className={`flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-xs transition-colors hover:bg-gs-light ${
                  person.id === current.id ? "border-gs-black font-medium" : "border-gs-gray/20"
                }`}
              >
                <PersonAvatar name={person.name} tone="none" className="h-6 w-6 text-[10px]" />
                {person.name}
              </button>
            </li>
          ))}
          {list.length > TRAY && (
            <li>
              <button
                type="button"
                aria-expanded={unfolded.includes(title)}
                onClick={() => setUnfolded((u) => (u.includes(title) ? u.filter((t) => t !== title) : [...u, title]))}
                className="rounded-full px-3 py-2 text-xs font-medium underline-offset-2 hover:underline"
              >
                {unfolded.includes(title) ? "Show fewer" : `Show ${list.length - TRAY} more`}
              </button>
            </li>
          )}
        </ul>
      </div>
    );

  const rows = [
    { label: "Tasks", kpis: kpis.filter((k) => !isBugKpi(k)) },
    { label: "Bugs", kpis: kpis.filter(isBugKpi) },
  ].filter((r) => r.kpis.length > 0);
  const pill = (k: KpiDef) => (
    <button
      key={k.key}
      type="button"
      aria-pressed={k.key === kpi.key}
      onClick={() => setKey(k.key)}
      className={`rounded-full border px-3.5 py-1.5 text-[0.8125rem] font-medium transition-colors ${
        k.key === kpi.key ? "border-gs-black bg-gs-black text-white" : "border-gs-gray/20 bg-white text-gs-black/80 hover:border-gs-gray/40"
      }`}
    >
      {k.name}
    </button>
  );

  return (
    <div className="mt-3 rounded-2xl border border-gs-gray/10 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="KPI to show" className="flex min-w-0 flex-col gap-2">
          {rows.map(({ label, kpis: list }) => (
            <div key={label} className="flex flex-wrap items-center gap-1.5">
              {rows.length > 1 && <span className="w-full text-xs font-medium text-gs-gray sm:w-10">{label}</span>}
              {list.map(pill)}
            </div>
          ))}
        </div>
        {people.length > TRAY && (
          <Select
            aria-label="Find a person"
            value={picked ?? ""}
            onChange={(e) => e.target.value && select(e.target.value)}
            className="w-52 rounded-lg border border-gs-gray/20 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">Find a person</option>
            {people.map((p) => (
              <option key={p.id} value={p.id} data-sub={p.detail}>{p.name}</option>
            ))}
          </Select>
        )}
      </div>

      <div className="mt-5 grid gap-6 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-gs-light p-4">
              <p className="text-xs font-medium text-gs-gray">{summary.title}</p>
              <p className="mt-1.5 font-heading text-3xl font-bold tracking-tight">
                {summary.big}
                <span className="text-base font-medium tracking-normal text-gs-gray">{` of ${summary.of}`}</span>
              </p>
            </div>
            <Mover title="Most improved" mover={best} none={`No one improved this ${unit}`} onSelect={select} />
            <Mover title="Slipped the most" mover={worst} none={`No one slipped this ${unit}`} onSelect={select} />
          </div>

          {markers.length > 0 && (
            <div className="mt-5">
              <PeopleMap kpi={kpi} markers={markers} teamFigures={teamFigures} mark={mark} selected={current.id} onSelect={select} unit={unit} />
            </div>
          )}
          {tray(`No ${kpi.name.toLowerCase()}`, clear)}
          {tray(count ? "No open tasks" : `Fewer than ${KPI_MIN_SAMPLE} ${isBugKpi(kpi) ? "closed bugs" : "completed tasks"}, so no figure`, missing)}
        </div>
        <aside ref={profile} aria-label={`Figures for ${current.name}`} className="scroll-mt-20 self-start xl:sticky xl:top-20">
          <PersonProfile person={current} kpis={kpis.filter((k) => !isBugKpi(k) || figuresOf(current)[k.key])} unit={unit} reference={reference} />
        </aside>
      </div>
    </div>
  );
}
