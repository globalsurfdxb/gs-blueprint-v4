import "server-only";
import { prisma } from "@/lib/prisma";
import type { CurrentUser } from "@/lib/auth";
import { isAdmin, isLead, ledGroupsWhere } from "@/lib/permissions";
import { KPI_KEYS, type AnyKpiKey } from "@/lib/kpi/catalog";
import { periodOf, type KpiPeriod, type KpiPeriodType } from "@/lib/kpi/periods";
import { AGENCY_SUBJECT } from "@/lib/kpi/snapshot";
import type { KpiSubjectType, Prisma } from "@/generated/prisma/client";

export type KpiFigure = { value: number; numerator: number; denominator: number };
export type KpiFigures = Partial<Record<AnyKpiKey, KpiFigure>>;
export type KpiRow = { id: string; name: string; detail?: string; figures: KpiFigures };

export type KpiView = {
  period: KpiPeriod | null;
  /** The neighbouring periods that have figures, for the back / forward arrows. */
  older: string | null;
  newer: string | null;
  updatedAt: Date | null;
  /** The viewer's overall figures (the agency, their cluster, the teams they lead, or their own), for the periods up to
   * and including this one, oldest first. */
  headline: { title: string; history: { period: KpiPeriod; figures: KpiFigures }[] }[];
  /** null = this viewer has no such table. */
  teams: KpiRow[] | null;
  /** `history` covers the same periods as the headline, oldest first. */
  people: (KpiRow & { history: KpiFigures[] })[] | null;
  /** Teams the people table can be narrowed to, when it spans more than one. */
  teamOptions: { id: string; name: string }[];
  team: string | null;
};

/** How many periods the trends go back. */
export const HISTORY: Record<KpiPeriodType, number> = { WEEK: 12, MONTH: 6 };

type Subject = { type: KpiSubjectType; id: string };
type Scope = {
  headline: (Subject & { title: string })[];
  /** The pods to list as teams, or null for no team table. */
  teams: Prisma.PodWhereInput | null;
  /** The people to list, as a filter on their role, or null for no people table. */
  people: Prisma.UserRoleWhereInput | null;
};

/**
 * What each role may see, narrowed the way the rest of the app narrows it:
 *  - Super Admin and Manager: the agency, every team, everyone.
 *  - Cluster Head: their cluster, its teams and people (only their pods when pod-restricted).
 *  - Lead or co-Lead: the teams they lead taken together, their own figures, and the Contributors of those teams. Not other
 *    Leads. A Lead an Admin has restricted to their own tasks only sees their own figures.
 *  - Anyone else: their own figures.
 */
async function kpiScope(user: CurrentUser): Promise<Scope> {
  const own = { type: "PERSON" as const, id: user.id, title: "My KPIs" };
  const delivery: Prisma.UserRoleWhereInput = { role: { in: ["CONTRIBUTOR", "LEAD"] } };

  if (isAdmin(user)) {
    return { headline: [{ type: "AGENCY", id: AGENCY_SUBJECT, title: "Whole agency" }], teams: {}, people: delivery };
  }

  const ch = user.roles.find((r) => r.role === "CLUSTER_HEAD");
  if (ch?.clusterId) {
    const pods = ch.restrictedPodIds;
    return pods.length > 0
      ? {
          // Several pods can't be combined into one figure (a median can't be averaged), so the team table leads instead.
          headline: pods.length === 1 ? [{ type: "TEAM", id: pods[0], title: "My team" }] : [],
          teams: { id: { in: pods } },
          people: { ...delivery, podId: { in: pods } },
        }
      : {
          headline: [{ type: "CLUSTER", id: ch.clusterId, title: ch.cluster?.name ?? "My cluster" }],
          teams: { clusterId: ch.clusterId },
          people: { ...delivery, clusterId: ch.clusterId },
        };
  }

  if (isLead(user) && !user.restrictToOwnTasks) {
    const led = await prisma.taskGroup.findMany({
      where: { ...ledGroupsWhere(user), podId: { not: null } },
      select: { podId: true },
      distinct: ["podId"],
    });
    if (led.length > 0) {
      return {
        headline: [{ type: "LEAD_TEAM", id: user.id, title: "Teams I lead" }, own],
        teams: null,
        people: { role: "CONTRIBUTOR", podId: { in: led.map((g) => g.podId!) } },
      };
    }
  }

  return { headline: [own], teams: null, people: null };
}

export async function getKpiView(
  user: CurrentUser,
  params: { type: KpiPeriodType; start?: string; team?: string },
): Promise<KpiView> {
  const scope = await kpiScope(user);

  // Every period with figures, newest first. The one asked for, or the latest.
  const available = (
    await prisma.kpiSnapshot.findMany({
      where: { periodType: params.type, subjectType: "AGENCY" },
      select: { periodStart: true },
      distinct: ["periodStart"],
      orderBy: { periodStart: "desc" },
    })
  ).map((p) => p.periodStart.toISOString().slice(0, 10));
  const index = Math.max(0, available.indexOf(params.start ?? ""));
  const start = available[index];
  const recent = available.slice(index, index + HISTORY[params.type]).reverse();

  const [pods, roles] = await Promise.all([
    scope.teams ? prisma.pod.findMany({ where: scope.teams, select: { id: true, name: true }, orderBy: { name: "asc" } }) : null,
    scope.people
      ? prisma.userRole.findMany({
          where: { AND: [scope.people, { user: { isActive: true }, userId: { not: user.id } }] },
          select: { podId: true, pod: { select: { name: true } }, user: { select: { id: true, name: true } } },
          orderBy: { user: { name: "asc" } },
        })
      : null,
  ]);

  const teamOptions = [
    ...new Map((roles ?? []).flatMap((r) => (r.podId && r.pod ? [[r.podId, { id: r.podId, name: r.pod.name }]] : []))).values(),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const team = teamOptions.length > 1 && teamOptions.some((t) => t.id === params.team) ? params.team! : null;
  const listed = roles?.filter((r) => !team || r.podId === team) ?? null;

  const day = (d: string) => new Date(`${d}T00:00:00Z`);
  const [rows, headlineRows, updated] = start
    ? await Promise.all([
        prisma.kpiSnapshot.findMany({
          where: {
            periodType: params.type,
            OR: [
              { subjectType: "TEAM", subjectId: { in: (pods ?? []).map((p) => p.id) }, periodStart: day(start) },
              { subjectType: "PERSON", subjectId: { in: (listed ?? []).map((r) => r.user.id) }, periodStart: { in: recent.map(day) } },
            ],
          },
        }),
        prisma.kpiSnapshot.findMany({
          where: {
            periodType: params.type,
            periodStart: { in: recent.map(day) },
            OR: scope.headline.map((h) => ({ subjectType: h.type, subjectId: h.id })),
          },
        }),
        prisma.kpiSnapshot.aggregate({
          where: { periodType: params.type, periodStart: day(start) },
          _max: { calculatedAt: true },
        }),
      ])
    : [[], [], null];

  const bySubject = new Map<string, KpiFigures>();
  for (const r of [...rows, ...headlineRows]) {
    const key = `${r.subjectType}:${r.subjectId}:${r.periodStart.toISOString().slice(0, 10)}`;
    const figures = bySubject.get(key) ?? {};
    figures[r.kpi as AnyKpiKey] = { value: r.value, numerator: r.numerator, denominator: r.denominator };
    bySubject.set(key, figures);
  }
  const figuresOf = (type: KpiSubjectType, id: string, periodStart = start) => bySubject.get(`${type}:${id}:${periodStart}`) ?? {};

  return {
    period: start ? periodOf(params.type, start) : null,
    older: available[index + 1] ?? null,
    newer: index > 0 ? available[index - 1] : null,
    updatedAt: updated?._max.calculatedAt ?? null,
    headline: scope.headline.map((h) => ({
      title: h.title,
      history: recent.map((s) => ({ period: periodOf(params.type, s), figures: figuresOf(h.type, h.id, s) })),
    })),
    teams: pods?.map((p) => ({ id: p.id, name: p.name, figures: figuresOf("TEAM", p.id) })) ?? null,
    people:
      listed?.map((r) => ({
        id: r.user.id,
        name: r.user.name,
        detail: r.pod?.name,
        figures: figuresOf("PERSON", r.user.id),
        history: recent.map((s) => figuresOf("PERSON", r.user.id, s)),
      })) ?? null,
    teamOptions,
    team,
  };
}

/** The agency's figures by month, oldest first, up to the latest: what the Manager dashboard shows. */
export type AgencyKpis = { period: KpiPeriod; figures: KpiFigures }[];

export async function getAgencyKpis(): Promise<AgencyKpis> {
  const rows = await prisma.kpiSnapshot.findMany({
    where: { periodType: "MONTH", subjectType: "AGENCY", subjectId: AGENCY_SUBJECT, kpi: { in: [...KPI_KEYS] } },
    orderBy: { periodStart: "desc" },
    // Up to one row per KPI for each month.
    take: HISTORY.MONTH * KPI_KEYS.length,
  });
  const months = new Map<string, KpiFigures>();
  for (const r of rows) {
    const start = r.periodStart.toISOString().slice(0, 10);
    months.set(start, { ...months.get(start), [r.kpi]: { value: r.value, numerator: r.numerator, denominator: r.denominator } });
  }
  return [...months].slice(0, HISTORY.MONTH).reverse().map(([start, figures]) => ({ period: periodOf("MONTH", start), figures }));
}
