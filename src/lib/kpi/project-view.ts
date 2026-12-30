import "server-only";
import { prisma } from "@/lib/prisma";
import type { CurrentUser } from "@/lib/auth";
import { isAdmin, isLead, ledGroupsWhere } from "@/lib/permissions";
import type { AnyKpiKey } from "@/lib/kpi/catalog";
import { periodOf, type KpiPeriod, type KpiPeriodType } from "@/lib/kpi/periods";
import { AGENCY_SUBJECT } from "@/lib/kpi/snapshot";
import { HISTORY, type KpiFigures } from "@/lib/kpi/view";
import type { Prisma } from "@/generated/prisma/client";

export type ProjectRow = { id: string; name: string; client: { id: string; name: string }; history: KpiFigures[] };

export type ProjectKpiView = {
  period: KpiPeriod | null;
  older: string | null;
  newer: string | null;
  updatedAt: Date | null;
  /** The periods up to and including this one, oldest first. Every `history` below lines up with them. */
  periods: KpiPeriod[];
  projects: ProjectRow[];
  /** The whole agency's own figures, for those who see every project. */
  agency: KpiFigures[] | null;
};

/**
 * The projects each role may see KPIs for, or null for none:
 *  - Super Admin and Manager: every project.
 *  - Cluster Head: their cluster's (only those their pods work on when pod-restricted).
 *  - Account/Client Services: their cluster's, and those they are the Account Manager of.
 *  - Lead or co-Lead: those where they lead a team.
 */
export function projectKpiScope(user: CurrentUser): Prisma.ProjectWhereInput | null {
  if (isAdmin(user)) return {};
  const ch = user.roles.find((r) => r.role === "CLUSTER_HEAD" && r.clusterId);
  if (ch) {
    return {
      clusterId: ch.clusterId!,
      ...(ch.restrictedPodIds.length > 0 ? { taskGroups: { some: { podId: { in: ch.restrictedPodIds } } } } : {}),
    };
  }
  const acs = user.roles.find((r) => r.role === "ACCOUNT_CLIENT_SERVICES");
  if (acs) return { OR: [{ accountManagerId: user.id }, ...(acs.clusterId ? [{ clusterId: acs.clusterId }] : [])] };
  if (isLead(user) && !user.restrictToOwnTasks) return { taskGroups: { some: ledGroupsWhere(user) } };
  return null;
}

export async function getProjectKpiView(
  scope: Prisma.ProjectWhereInput,
  params: { type: KpiPeriodType; start?: string; wholeAgency: boolean },
): Promise<ProjectKpiView> {
  const [projects, starts] = await Promise.all([
    prisma.project.findMany({
      where: { AND: [scope, { archivedAt: null }] },
      select: { id: true, name: true, client: { select: { id: true, name: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.kpiSnapshot.findMany({
      where: { periodType: params.type, subjectType: "PROJECT" },
      select: { periodStart: true },
      distinct: ["periodStart"],
      orderBy: { periodStart: "desc" },
    }),
  ]);
  const available = starts.map((p) => p.periodStart.toISOString().slice(0, 10));
  const index = Math.max(0, available.indexOf(params.start ?? ""));
  const recent = available.slice(index, index + HISTORY[params.type]).reverse();

  const rows = await prisma.kpiSnapshot.findMany({
    where: {
      periodType: params.type,
      periodStart: { in: recent.map((d) => new Date(`${d}T00:00:00Z`)) },
      OR: [
        { subjectType: "PROJECT", subjectId: { in: projects.map((p) => p.id) } },
        ...(params.wholeAgency ? [{ subjectType: "AGENCY" as const, subjectId: AGENCY_SUBJECT }] : []),
      ],
    },
  });
  const bySubject = new Map<string, KpiFigures>();
  let updatedAt: Date | null = null;
  for (const r of rows) {
    const start = r.periodStart.toISOString().slice(0, 10);
    const key = `${r.subjectId}:${start}`;
    const figures = bySubject.get(key) ?? {};
    figures[r.kpi as AnyKpiKey] = { value: r.value, numerator: r.numerator, denominator: r.denominator };
    bySubject.set(key, figures);
    if (start === available[index] && (!updatedAt || r.calculatedAt > updatedAt)) updatedAt = r.calculatedAt;
  }
  const historyOf = (id: string) => recent.map((s) => bySubject.get(`${id}:${s}`) ?? {});

  return {
    period: available[index] ? periodOf(params.type, available[index]) : null,
    older: available[index + 1] ?? null,
    newer: index > 0 ? available[index - 1] : null,
    updatedAt,
    periods: recent.map((s) => periodOf(params.type, s)),
    projects: projects.map((p) => ({ ...p, history: historyOf(p.id) })),
    agency: params.wholeAgency ? historyOf(AGENCY_SUBJECT) : null,
  };
}
