import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { canViewKpis } from "@/lib/permissions";
import { KPI_CATALOG, KPI_MIN_SAMPLE, type KpiDef } from "@/lib/kpi/catalog";
import type { KpiPeriodType } from "@/lib/kpi/periods";
import { periodLabel, periodTick, plotValue, present, valueText } from "@/lib/kpi/present";
import { getKpiView, type KpiRow } from "@/lib/kpi/view";
import { formatLocalDateTime, getLocalDateString } from "@/lib/timezone";
import { PageHeader } from "@/components/page-header";
import { KpiTile } from "./kpi-tile";
import { PeopleView } from "./people-view";
import { TeamSelect } from "./team-select";
import { TeamChart, type TeamMeasure } from "./team-chart";
import { TrendChart } from "./trend-chart";

function KpiTable({ rows, nameLabel, kpis }: { rows: KpiRow[]; nameLabel: string; kpis: KpiDef[] }) {
  return (
    <div className="mt-2 overflow-x-auto rounded-xl border border-gs-gray/10">
      <table className="w-full min-w-[820px] text-sm">
        <thead className="border-b border-gs-gray/10 bg-gs-light/60 text-left text-[11px] font-semibold uppercase tracking-wider text-gs-gray">
          <tr>
            <th className="whitespace-nowrap px-4 py-2">{nameLabel}</th>
            {kpis.map((k) => (
              <th key={k.key} className="whitespace-nowrap px-4 py-2" title={k.description}>{k.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-gs-gray/10 align-top">
              <td className="whitespace-nowrap px-4 py-2.5">
                <span className="block font-medium">{r.name}</span>
                {r.detail && <span className="block text-xs text-gs-gray">{r.detail}</span>}
              </td>
              {kpis.map((k) => {
                const p = present(k, r.figures[k.key]);
                return (
                  <td key={k.key} className="whitespace-nowrap px-4 py-2.5 tabular-nums">
                    <span className={`block ${p.alert ? "font-semibold text-gs-red" : p.muted ? "text-gs-gray" : "font-semibold"}`}>
                      {p.value}
                    </span>
                    <span className="block text-xs text-gs-gray">{p.basis}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The two percentages share the trend chart and its 0 to 100 scale; the tiles carry the trend of the other three. */
const RATES = KPI_CATALOG.filter((k) => k.kind === "rate");

/** The teams ordered on each KPI, highest first, with those that have no usable figure last. */
function teamMeasures(teams: KpiRow[], kpis: KpiDef[]): TeamMeasure[] {
  return kpis.map((k) => {
    const rows = teams
      .map((t) => {
        const value = plotValue(k, t.figures[k.key]);
        const p = present(k, t.figures[k.key]);
        return { id: t.id, name: t.name, value, text: value === null ? "—" : valueText(k, value), basis: p.basis };
      })
      .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
    return {
      key: k.key,
      name: k.name,
      alert: k.kind === "count",
      max: k.kind === "rate" ? 100 : Math.max(1, ...rows.map((r) => r.value ?? 0)),
      rows,
    };
  });
}

const card = "rounded-2xl border border-gs-gray/10 bg-white p-5 shadow-sm";
const heading = "font-heading text-base font-semibold tracking-tight";

export default async function KpisPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!canViewKpis(user)) redirect("/");

  const sp = await searchParams;
  const text = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const type: KpiPeriodType = sp.view === "month" ? "MONTH" : "WEEK";
  const view = await getKpiView(user, { type, start: text(sp.start), team: text(sp.team) });

  const href = (next: { type?: KpiPeriodType; start?: string | null; team?: string | null }) => {
    const q = new URLSearchParams();
    if ((next.type ?? type) === "MONTH") q.set("view", "month");
    // Switching between weeks and months starts at the latest one.
    const start = next.start !== undefined ? next.start : next.type && next.type !== type ? null : view.period?.start;
    if (start) q.set("start", start);
    const team = next.team !== undefined ? next.team : view.team;
    if (team) q.set("team", team);
    const qs = q.toString();
    return qs ? `/kpis?${qs}` : "/kpis";
  };

  // Overdue and stuck work are only recorded from the first snapshot on, so older periods leave them out.
  const all = [...view.headline.flatMap((h) => h.history.map((p) => p.figures)), ...(view.teams ?? []).map((r) => r.figures), ...(view.people ?? []).map((r) => r.figures)];
  const kpis = KPI_CATALOG.filter((k) => !k.pointInTime || !view.newer || all.some((f) => f[k.key]));

  const unit = type === "WEEK" ? "week" : "month";
  // Teams and people with no tasks in the period only add empty rows: teams are left out, people are named in one line.
  const hasFigures = (r: KpiRow) => Object.keys(r.figures).length > 0;
  const teams = view.teams?.filter(hasFigures);
  const people = view.people?.filter(hasFigures);
  const idle = view.people?.filter((r) => !hasFigures(r)) ?? [];
  const main = view.headline[0];
  // What people are compared with: the team they are narrowed to, otherwise the first headline.
  const oneTeam = view.team ? teams?.find((t) => t.id === view.team) : undefined;
  const reference = oneTeam ?? (main ? { name: main.title, figures: main.history[main.history.length - 1]?.figures ?? {} } : null);
  const inProgress = view.period !== null && view.period.end >= getLocalDateString(user.location, new Date());

  const arrow = "flex h-8 w-8 items-center justify-center rounded-lg text-gs-gray";
  return (
    <div>
      <PageHeader
        title="KPIs"
        description="How work is being delivered. Figures are updated every night."
        actions={
          view.updatedAt && (
            <span className="rounded-full bg-white px-3 py-1.5 text-xs font-medium text-gs-gray shadow-sm ring-1 ring-gs-gray/15">
              {`Updated ${formatLocalDateTime(view.updatedAt, user.location)}`}
            </span>
          )
        }
      />

      {!view.period ? (
        <p className="mt-6 rounded-xl border border-gs-gray/10 bg-white px-5 py-6 text-sm text-gs-gray shadow-sm">
          No KPI figures yet. The first ones appear after tonight&apos;s update.
        </p>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <nav aria-label="Period length" className="inline-flex gap-0.5 rounded-[0.625rem] bg-gs-gray/10 p-0.5">
              {(["WEEK", "MONTH"] as const).map((t) => (
                <Link
                  key={t}
                  href={href({ type: t })}
                  aria-current={t === type ? "true" : undefined}
                  className={`flex h-8 items-center rounded-lg px-4 text-[0.8125rem] font-medium transition-colors ${
                    t === type ? "bg-white text-gs-black shadow-sm" : "text-gs-gray hover:text-gs-black"
                  }`}
                >
                  {t === "WEEK" ? "Weekly" : "Monthly"}
                </Link>
              ))}
            </nav>
            <div className="flex items-center gap-1">
              {view.older ? (
                <Link href={href({ start: view.older })} aria-label={`Previous ${type.toLowerCase()}`} className={`${arrow} hover:bg-white hover:text-gs-black`}>←</Link>
              ) : (
                <span aria-hidden className={`${arrow} opacity-30`}>←</span>
              )}
              <span className="min-w-48 text-center text-sm font-medium tabular-nums">
                {periodLabel(view.period)}
                {inProgress && <span className="block text-xs font-normal text-gs-gray">{`This ${unit}, so far`}</span>}
              </span>
              {view.newer ? (
                <Link href={href({ start: view.newer })} aria-label={`Next ${type.toLowerCase()}`} className={`${arrow} hover:bg-white hover:text-gs-black`}>→</Link>
              ) : (
                <span aria-hidden className={`${arrow} opacity-30`}>→</span>
              )}
            </div>
          </div>

          {view.headline.map((h) => (
            <section key={h.title} className="mt-6">
              <h2 className={heading}>{h.title}</h2>
              <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
                {kpis.map((k) => (
                  <KpiTile key={k.key} kpi={k} unit={unit} history={h.history.map((p) => p.figures[k.key])} />
                ))}
              </div>
            </section>
          ))}

          <div className={`mt-6 grid gap-4 ${main && teams ? "xl:grid-cols-2" : ""}`}>
            {main && (
              <section className={card}>
                <h2 className={heading}>Delivery and quality over time</h2>
                <p className="mt-0.5 text-sm text-gs-gray">{`${main.title}, by ${unit}`}</p>
                <TrendChart
                  key={`${type}-${view.period.start}`}
                  series={RATES.map((k) => k.name)}
                  points={main.history.map((p) => ({
                    label: periodLabel(p.period),
                    tick: periodTick(p.period),
                    values: RATES.map((k) => plotValue(k, p.figures[k.key])),
                    basis: RATES.map((k) => present(k, p.figures[k.key]).basis),
                  }))}
                />
              </section>
            )}
            {teams && (
              <section className={card}>
                <h2 className={heading}>Compare teams</h2>
                {teams.length === 0 ? (
                  <p className="mt-3 text-sm text-gs-gray">No team had tasks in this period.</p>
                ) : (
                  <TeamChart measures={teamMeasures(teams, kpis)} />
                )}
              </section>
            )}
          </div>

          {people && (
            <section className="mt-8">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className={heading}>People</h2>
                  <p className="mt-0.5 text-sm text-gs-gray">Choose a KPI to see where everyone stands. Select a person for all their figures.</p>
                </div>
                {view.teamOptions.length > 1 && (
                  <TeamSelect
                    value={view.team ?? ""}
                    options={[{ id: "", name: "All teams", href: href({ team: null }) }, ...view.teamOptions.map((t) => ({ ...t, href: href({ team: t.id }) }))]}
                  />
                )}
              </div>
              {people.length > 0 && (
                <PeopleView
                  people={people.map(({ id, name, detail, history }) => ({ id, name, detail, history }))}
                  keys={kpis.map((k) => k.key)}
                  unit={unit}
                  reference={reference && { name: reference.name, figures: reference.figures }}
                  teams={(teams ?? []).map(({ name, figures }) => ({ name, figures }))}
                />
              )}
              {idle.length > 0 && (
                <details open={idle.length <= 10} className="mt-3 text-sm text-gs-gray">
                  <summary className="cursor-pointer font-medium text-gs-black/80">{`No tasks this ${unit} (${idle.length})`}</summary>
                  <p className="mt-1">{idle.map((p) => p.name).join(", ")}</p>
                </details>
              )}
              {view.people?.length === 0 && <p className="mt-3 text-sm text-gs-gray">No people in your scope yet.</p>}
            </section>
          )}

          <details className={`mt-6 ${card}`}>
            <summary className="cursor-pointer text-sm font-medium">View all figures as tables</summary>
            {view.headline.map((h) => (
              <div key={h.title} className="mt-4">
                <h3 className="text-sm font-semibold">{h.title}</h3>
                <KpiTable
                  rows={[...h.history].reverse().map((p) => ({ id: p.period.start, name: periodLabel(p.period), figures: p.figures }))}
                  nameLabel={type === "WEEK" ? "Week" : "Month"}
                  kpis={kpis}
                />
              </div>
            ))}
            {teams && teams.length > 0 && (
              <div className="mt-6">
                <h3 className="text-sm font-semibold">Teams</h3>
                <KpiTable rows={teams} nameLabel="Team" kpis={kpis} />
              </div>
            )}
            {people && people.length > 0 && (
              <div className="mt-6">
                <h3 className="text-sm font-semibold">People</h3>
                <KpiTable rows={people} nameLabel="Person" kpis={kpis} />
              </div>
            )}
          </details>
        </>
      )}

      <section className={`mt-6 ${card}`}>
        <h2 className={heading}>What each KPI means</h2>
        <dl className="mt-3 grid gap-x-8 gap-y-3 text-sm md:grid-cols-2">
          {KPI_CATALOG.map((k) => (
            <div key={k.key}>
              <dt className="font-medium">{k.name}</dt>
              <dd className="text-gs-gray">{k.description}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-gs-gray">
          {`A percentage or a number of days needs at least ${KPI_MIN_SAMPLE} completed tasks, so a small number of tasks can't distort it. A task counts for the person it is assigned to. Subtasks are not counted.`}
        </p>
      </section>
    </div>
  );
}
