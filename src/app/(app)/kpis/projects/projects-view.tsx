"use client";

import { useRef, useState } from "react";
import { BUDGET_WARNING, KPI_CATALOG, PROJECT_KPI_CATALOG, type AnyKpiKey, type KpiDef } from "@/lib/kpi/catalog";
import type { KpiFigures } from "@/lib/kpi/view";
import { plotValue, present, valueText } from "@/lib/kpi/present";
import { BUDGET_KPI } from "@/lib/kpi/project-summary";
import { Select } from "@/components/select";
import type { Tone } from "../person-avatar";
import { PersonProfile } from "../person-profile";
import { ProjectMap, type Lane } from "./project-map";

/** `history` runs up to and including the period on screen, oldest first. */
export type Project = { id: string; name: string; client: string; history: KpiFigures[] };

const CATALOG: KpiDef[] = [...PROJECT_KPI_CATALOG, ...KPI_CATALOG];
const LANES: AnyKpiKey[] = ["BUDGET", "OVERDUE", "ON_TIME", "CONTENT_ON_TIME", "SPRINT_DONE", "BUG_OVERDUE", "BUG_REOPEN"];
const FIND_FROM = 8;

const latest = (p: Project) => p.history[p.history.length - 1] ?? {};

/** Hours used against the hours allowed, with a tick at 100%. */
function BudgetBar({ figures }: { figures: KpiFigures }) {
  const f = figures.BUDGET;
  const used = plotValue(BUDGET_KPI, f);
  if (!f || used === null) return <p className="rounded-xl bg-gs-light p-3 text-sm text-gs-gray">No hours budget is set for this project.</p>;
  const scale = Math.max(100, used);
  const color = used > 100 ? "bg-kpi-problem" : used >= BUDGET_WARNING ? "bg-kpi-behind" : "bg-kpi-ahead";
  return (
    <div className="rounded-xl bg-gs-light p-3">
      <p className="flex items-baseline justify-between gap-3 text-xs font-medium text-gs-gray">
        Budget used
        <span className={`font-heading text-xl font-bold tracking-tight ${used > 100 ? "text-gs-red" : "text-gs-black"}`}>{`${used}%`}</span>
      </p>
      <div aria-hidden className="relative mt-1.5 h-2.5 rounded-full bg-gs-gray/20">
        <div className={`h-full rounded-full transition-[width] duration-700 ease-out ${color}`} style={{ width: `${(used / scale) * 100}%` }} />
        {used > 100 && <span className="absolute -inset-y-1 w-0.5 bg-gs-black" style={{ left: `${(100 / scale) * 100}%` }} />}
      </div>
      <p className="mt-1.5 text-xs text-gs-gray">
        {present(BUDGET_KPI, f).basis}
        {used > 100 && `, ${Math.max(1, f.numerator - f.denominator)} over`}
      </p>
    </div>
  );
}

/** Where every project stands on each KPI, and the full figures of whichever is selected. `projects` come most urgent first. */
export function ProjectsView({
  projects,
  together,
  unit,
}: {
  projects: Project[];
  /** All the projects in view as one: what each is compared with. */
  together: { name: string; figures: KpiFigures };
  unit: "week" | "month";
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const profile = useRef<HTMLElement>(null);
  const current = projects.find((p) => p.id === picked) ?? projects[0];

  const select = (id: string) => {
    setPicked(id);
    // Beside the map on a wide screen, below it on a narrow one, where it would otherwise change out of sight.
    if (!window.matchMedia("(min-width: 80rem)").matches) profile.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const lanes: Lane[] = LANES.map((key) => {
    const kpi = CATALOG.find((k) => k.key === key)!;
    const overall = kpi.kind === "rate" && projects.length > 1 ? plotValue(kpi, together.figures[key]) : null;
    const mark =
      kpi.kind === "budget" ? { text: "Line = full budget", value: 100 } : overall !== null ? { text: `${together.name} ${valueText(kpi, overall)}`, value: overall } : null;
    const tone = (v: number): Tone => {
      if (kpi.kind === "budget") return v > 100 ? "problem" : v >= BUDGET_WARNING ? "behind" : "ahead";
      if (kpi.kind === "count") return v > 0 ? "problem" : "ahead";
      return overall === null || (kpi.higherIsBetter ? v >= overall : v <= overall) ? "ahead" : "behind";
    };
    const markers = projects.flatMap((p) => {
      const value = plotValue(kpi, latest(p)[key]);
      return value === null ? [] : [{ id: p.id, name: p.name, client: p.client, value, basis: present(kpi, latest(p)[key]).basis, tone: tone(value) }];
    });
    return { kpi, markers, mark };
  });
  const shown = lanes.filter((l) => l.markers.length > 0);
  const empty = lanes.filter((l) => l.markers.length === 0);
  // The panel leaves out percentages this project has no figure for; the budget has its own bar.
  const kpis = CATALOG.filter((k) => k.key !== "BUDGET" && plotValue(k, latest(current)[k.key]) !== null);

  return (
    <div className="mt-3 rounded-2xl border border-gs-gray/10 bg-white p-5 shadow-sm">
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0">
          {projects.length > FIND_FROM && (
            <div className="mb-3 flex justify-end">
              <Select
                aria-label="Find a project"
                value={picked ?? ""}
                onChange={(e) => e.target.value && select(e.target.value)}
                className="w-60 rounded-lg border border-gs-gray/20 bg-white px-3 py-1.5 text-sm"
              >
                <option value="">Find a project</option>
                {[...projects].sort((a, b) => a.name.localeCompare(b.name)).map((p) => (
                  <option key={p.id} value={p.id} data-sub={p.client}>{p.name}</option>
                ))}
              </Select>
            </div>
          )}
          <ProjectMap lanes={shown} selected={current.id} onSelect={select} />
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-gs-gray">
            {([
              ["bg-kpi-ahead", "Level or better"],
              ["bg-kpi-behind", `Behind the line, or ${BUDGET_WARNING}% of budget used`],
              ["bg-kpi-problem", "Over budget, or overdue work"],
            ] as const).map(([color, label]) => (
              <li key={label} className="flex items-center gap-1.5">
                <span aria-hidden className={`h-2.5 w-2.5 rounded-sm ${color}`} />
                {label}
              </li>
            ))}
            <li>The dotted line follows the selected project</li>
          </ul>
          {empty.length > 0 && <p className="mt-3 text-xs text-gs-gray">{`Not enough to show for: ${empty.map((l) => l.kpi.name.toLowerCase()).join(", ")}.`}</p>}
        </div>
        <aside ref={profile} aria-label={`Figures for ${current.name}`} className="scroll-mt-20 self-start xl:sticky xl:top-20">
          <PersonProfile
            person={{ name: current.name, detail: current.client, history: current.history }}
            kpis={kpis}
            unit={unit}
            reference={projects.length > 1 ? together : null}
            link={{ href: `/projects/${current.id}`, label: "Open", title: `Open ${current.name}` }}
            lead={<BudgetBar figures={latest(current)} />}
          />
        </aside>
      </div>
    </div>
  );
}
