import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { canViewKpis } from "@/lib/permissions";
import { KPI_CATALOG, KPI_MIN_SAMPLE, PROJECT_KPI_CATALOG, type KpiDef } from "@/lib/kpi/catalog";
import type { KpiPeriodType } from "@/lib/kpi/periods";
import { plural } from "@/lib/kpi/present";
import { getProjectKpiView, projectKpiScope, type ProjectRow } from "@/lib/kpi/project-view";
import { combine, OVER_BUDGET, overdueCount, projectTone } from "@/lib/kpi/project-summary";
import type { KpiFigures } from "@/lib/kpi/view";
import { isAdmin } from "@/lib/permissions";
import { formatLocalDateTime, getLocalDateString } from "@/lib/timezone";
import { PageHeader } from "@/components/page-header";
import { KpiGlossary } from "../kpi-glossary";
import { KpiTabs, PeriodNav } from "../kpi-nav";
import { KpiTable } from "../kpi-table";
import { KpiTile } from "../kpi-tile";
import { ClientList, type ClientCard } from "./client-list";
import { ProjectsView } from "./projects-view";

const heading = "font-heading text-base font-semibold tracking-tight";
const RANK = { problem: 0, behind: 1, ahead: 2, none: 3 };

export default async function ProjectKpisPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!canViewKpis(user)) redirect("/");
  const scope = projectKpiScope(user);
  if (!scope) redirect("/kpis");

  const sp = await searchParams;
  const text = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  // Projects move slower than people, so months come first here.
  const type: KpiPeriodType = sp.view === "week" ? "WEEK" : "MONTH";
  const view = await getProjectKpiView(scope, { type, start: text(sp.start), wholeAgency: isAdmin(user) });

  const now = (p: ProjectRow): KpiFigures => p.history[p.history.length - 1] ?? {};
  // Most urgent first: over budget, then by how much of the budget is used and how much work is overdue.
  const ranked = [...view.projects].sort(
    (a, b) =>
      RANK[projectTone(now(a))] - RANK[projectTone(now(b))] ||
      (now(b).BUDGET?.value ?? 0) - (now(a).BUDGET?.value ?? 0) ||
      overdueCount(now(b)) - overdueCount(now(a)) ||
      a.name.localeCompare(b.name),
  );
  const client = view.projects.find((p) => p.client.id === text(sp.client))?.client ?? null;

  const href = (next: { type?: KpiPeriodType; start?: string; client?: string | null }) => {
    const q = new URLSearchParams();
    if ((next.type ?? type) === "WEEK") q.set("view", "week");
    const start = next.start ?? (next.type && next.type !== type ? null : view.period?.start);
    if (start) q.set("start", start);
    const c = next.client !== undefined ? next.client : client?.id;
    if (c) q.set("client", c);
    const qs = q.toString();
    return qs ? `/kpis/projects?${qs}` : "/kpis/projects";
  };

  const unit = type === "WEEK" ? "week" : "month";
  const inView = ranked.filter((p) => !client || p.client.id === client.id);
  const measured = inView.filter((p) => Object.keys(now(p)).length > 0);
  const idle = inView.filter((p) => Object.keys(now(p)).length === 0);
  const together = view.periods.map((_, i) => combine(inView.map((p) => p.history[i])));

  // A median can't be combined from several projects, so the fix time is only known for the whole agency.
  const tiles: { kpi: KpiDef; history: KpiFigures[] }[] = PROJECT_KPI_CATALOG.flatMap((k) => {
    // Overdue and stuck bugs are only recorded from their first snapshot on, so older periods leave them out.
    if (k.pointInTime && view.newer && !together.some((f) => f[k.key])) return [];
    if (k.key === "BUDGET") return [{ kpi: OVER_BUDGET, history: together }];
    if (k.kind !== "days") return [{ kpi: k, history: together }];
    return view.agency && !client ? [{ kpi: k, history: view.agency }] : [];
  });

  const byClient = new Map<string, ProjectRow[]>();
  for (const p of ranked) byClient.set(p.client.id, [...(byClient.get(p.client.id) ?? []), p]);
  const clients = [...byClient.values()].map((projects) => ({ ...projects[0].client, projects, figures: combine(projects.map(now)) }));
  const cards: ClientCard[] = clients.map(({ id, name, projects, figures }) => {
    const over = figures.BUDGET?.numerator ?? 0;
    const tasks = figures.OVERDUE?.numerator ?? 0;
    const bugs = figures.BUG_OVERDUE?.numerator ?? 0;
    const overdue = [tasks > 0 && plural(tasks, "task"), bugs > 0 && plural(bugs, "bug")].filter(Boolean).join(" and ");
    const notes = [over > 0 && `${over} over budget`, overdue && `${overdue} overdue`].filter(Boolean);
    return {
      id,
      name,
      href: href({ client: id === client?.id ? null : id }),
      projects: projects.map((p) => ({ id: p.id, name: p.name, tone: projectTone(now(p)) })),
      note: notes.join(", ") || (Object.keys(figures).length > 0 ? "Within budget, nothing overdue" : `No work measured this ${unit}`),
    };
  });

  // Without a single figure a column only holds dashes.
  const columns = [...PROJECT_KPI_CATALOG, ...KPI_CATALOG].filter((k) => inView.some((p) => now(p)[k.key]));
  const clientColumns = columns.filter((k) => k.kind !== "days").map((k) => (k.key === "BUDGET" ? OVER_BUDGET : k));

  return (
    <div>
      <PageHeader
        title="KPIs"
        description="How projects are doing on budget, content, sprints and bugs. Figures are updated every night."
        actions={
          view.updatedAt && (
            <span className="rounded-full bg-white px-3 py-1.5 text-xs font-medium text-gs-gray shadow-sm ring-1 ring-gs-gray/15">
              {`Updated ${formatLocalDateTime(view.updatedAt, user.location)}`}
            </span>
          )
        }
      />
      <KpiTabs active="projects" />

      {!view.period ? (
        <p className="mt-6 rounded-xl border border-gs-gray/10 bg-white px-5 py-6 text-sm text-gs-gray shadow-sm">
          No project figures yet. The first ones appear after tonight&apos;s update.
        </p>
      ) : (
        <>
          <PeriodNav
            period={view.period}
            older={view.older}
            newer={view.newer}
            inProgress={view.period.end >= getLocalDateString(user.location, new Date())}
            href={href}
          />

          <section className="mt-6">
            <h2 className={heading}>{client ? client.name : view.agency ? "All projects" : "Projects in view"}</h2>
            <div className={`mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 ${tiles.length === 5 ? "xl:grid-cols-5" : tiles.length === 6 ? "" : "xl:grid-cols-4"}`}>
              {tiles.map((t) => (
                <KpiTile key={t.kpi.key} kpi={t.kpi} unit={unit} history={t.history.map((f) => f[t.kpi.key])} />
              ))}
            </div>
          </section>

          {cards.length > 1 && (
            <section className="mt-8">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className={heading}>Clients</h2>
                  <p className="mt-0.5 text-sm text-gs-gray">Each block is a project. Choose a client to see only theirs.</p>
                </div>
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gs-gray">
                  {([["bg-kpi-problem", "Over budget"], ["bg-kpi-behind", "80% used, or work overdue"], ["bg-kpi-ahead", "Neither"]] as const).map(([color, label]) => (
                    <li key={label} className="flex items-center gap-1.5">
                      <span aria-hidden className={`h-2.5 w-2.5 rounded-sm ${color}`} />
                      {label}
                    </li>
                  ))}
                </ul>
              </div>
              <ClientList clients={cards} selected={client?.id ?? null} />
            </section>
          )}

          <section className="mt-8">
            <h2 className={heading}>Projects</h2>
            <p className="mt-0.5 text-sm text-gs-gray">Every project on every KPI. Select one for all its figures.</p>
            {measured.length > 0 ? (
              <ProjectsView
                key={client?.id ?? "all"}
                projects={measured.map(({ id, name, client: c, history }) => ({ id, name, client: c.name, history }))}
                together={{ name: client ? "This client" : "All projects", figures: together[together.length - 1] }}
                unit={unit}
              />
            ) : (
              <p className="mt-3 rounded-xl border border-gs-gray/10 bg-white px-5 py-6 text-sm text-gs-gray shadow-sm">{`No project had work to measure this ${unit}.`}</p>
            )}
            {idle.length > 0 && (
              <details open={idle.length <= 10} className="mt-3 text-sm text-gs-gray">
                <summary className="cursor-pointer font-medium text-gs-black/80">{`No work measured this ${unit} (${idle.length})`}</summary>
                <p className="mt-1">{idle.map((p) => p.name).join(", ")}</p>
              </details>
            )}
          </section>

          {measured.length > 0 && (
            <details className="mt-6 rounded-2xl border border-gs-gray/10 bg-white p-5 shadow-sm">
              <summary className="cursor-pointer text-sm font-medium">View all figures as tables</summary>
              {!client && cards.length > 1 && (
                <div className="mt-4">
                  <h3 className="text-sm font-semibold">Clients</h3>
                  <KpiTable rows={clients.map((c) => ({ id: c.id, name: c.name, detail: plural(c.projects.length, "project"), figures: c.figures }))} nameLabel="Client" kpis={clientColumns} />
                </div>
              )}
              <div className="mt-6">
                <h3 className="text-sm font-semibold">Projects</h3>
                <KpiTable rows={measured.map((p) => ({ id: p.id, name: p.name, detail: p.client.name, figures: now(p) }))} nameLabel="Project" kpis={columns} />
              </div>
            </details>
          )}
        </>
      )}

      <KpiGlossary
        kpis={PROJECT_KPI_CATALOG}
        note={`A percentage or a number of days needs at least ${KPI_MIN_SAMPLE} tasks, posts or bugs, so a small number can't distort it. A client's figures are those of its projects taken together.`}
      />
    </div>
  );
}
