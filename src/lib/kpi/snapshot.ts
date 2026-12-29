import "server-only";
import { prisma } from "@/lib/prisma";
import { loadUsersForAccessChecks } from "@/lib/auth";
import { isStuck, recentActivity } from "@/lib/stuck";
import { isLeadOfGroup } from "@/lib/permissions";
import { addDays, getLocalDateString } from "@/lib/timezone";
import { calculateKpis, type KpiTask } from "@/lib/kpi/calculate";
import { KPI_CATALOG } from "@/lib/kpi/catalog";
import { periodOf, periodsBetween, type KpiPeriod } from "@/lib/kpi/periods";
import type { KpiSubjectType, Prisma } from "@/generated/prisma/client";

/** The agency's calendar: which week or month "today" falls in. Each task is still judged by its assignee's own day. */
const AGENCY_LOCATION = "DUBAI";
export const AGENCY_SUBJECT = "all";

// How far back the very first run fills in, for the KPIs that can be worked out for the past.
const FIRST_RUN_DAYS = 91;

/**
 * Work out every KPI for every person, team, Lead, project, cluster and the agency, and store the figures. Covers the
 * current week and month, plus yesterday's when a new one has just begun, so each period gets its final figures once it is
 * over. Rerunning replaces a period's rows.
 *
 * Overdue and stuck work describe the open tasks right now, so past periods filled in on the first run only get the
 * completed-task KPIs. Subtasks and archived projects are left out, as on the dashboard.
 */
export async function takeKpiSnapshot(now = new Date()): Promise<{ periods: number; rows: number }> {
  const today = getLocalDateString(AGENCY_LOCATION, now);
  const yesterday = addDays(today, -1);

  const live = (["WEEK", "MONTH"] as const).flatMap((type) => periodsBetween(type, yesterday, today));
  const firstRun = (await prisma.kpiSnapshot.count()) === 0;
  const isLive = (p: KpiPeriod) => live.some((l) => l.type === p.type && l.start === p.start);
  const past = firstRun
    ? (["WEEK", "MONTH"] as const)
        .flatMap((type) => periodsBetween(type, periodOf(type, addDays(today, -FIRST_RUN_DAYS)).start, yesterday))
        .filter((p) => !isLive(p))
    : [];
  const periods = [...past, ...live];
  const earliest = periods.reduce((min, p) => (p.start < min ? p.start : min), today);

  const [tasks, groups, leads] = await Promise.all([
    prisma.task.findMany({
      where: {
        parentTaskId: null,
        project: { archivedAt: null },
        // A day's margin: a local day starts before the same UTC day.
        OR: [{ status: { not: "COMPLETED" } }, { completedAt: { gte: new Date(`${addDays(earliest, -1)}T00:00:00Z`) } }],
      },
      select: {
        status: true,
        taskType: true,
        createdAt: true,
        completedAt: true,
        updatedAt: true,
        ...recentActivity(now),
        dueDate: true,
        revisionCount: true,
        projectId: true,
        groupId: true,
        assignedToId: true,
        assignedTo: { select: { location: true } },
      },
    }),
    prisma.taskGroup.findMany({ select: { id: true, leadUserId: true, podId: true, clusterId: true } }),
    loadUsersForAccessChecks({ roles: { some: { role: "LEAD" } } }),
  ]);

  const groupById = new Map(groups.map((g) => [g.id, g]));
  // Named Leads and co-Leads alike, by the same rule as every "Lead of this group" check in the app.
  const leadsOfGroup = new Map(groups.map((g) => [g.id, leads.filter((u) => isLeadOfGroup(u, g)).map((u) => u.id)]));

  const subjects = new Map<string, { type: KpiSubjectType; id: string; tasks: KpiTask[] }>();
  const add = (type: KpiSubjectType, id: string | null | undefined, task: KpiTask) => {
    if (!id) return;
    const key = `${type}:${id}`;
    const subject = subjects.get(key) ?? { type, id, tasks: [] };
    subject.tasks.push(task);
    subjects.set(key, subject);
  };
  for (const t of tasks) {
    const task: KpiTask = { ...t, location: t.assignedTo?.location ?? null, stuck: isStuck(t, now) };
    const group = t.groupId ? groupById.get(t.groupId) : undefined;
    add("AGENCY", AGENCY_SUBJECT, task);
    add("PROJECT", t.projectId, task);
    add("PERSON", t.assignedToId, task);
    add("TEAM", group?.podId, task);
    add("CLUSTER", group?.clusterId, task);
    for (const leadId of group ? leadsOfGroup.get(group.id)! : []) add("LEAD_TEAM", leadId, task);
  }

  const rows: Prisma.KpiSnapshotCreateManyInput[] = [];
  for (const period of periods) {
    const kpis = KPI_CATALOG.filter((k) => !k.pointInTime || isLive(period));
    for (const s of subjects.values()) {
      const results = calculateKpis(s.tasks, period, now);
      for (const { key } of kpis) {
        const { value, numerator, denominator } = results[key];
        if (value === null) continue;
        rows.push({
          kpi: key,
          subjectType: s.type,
          subjectId: s.id,
          periodType: period.type,
          periodStart: new Date(`${period.start}T00:00:00Z`),
          value,
          numerator,
          denominator,
          calculatedAt: now,
        });
      }
    }
  }

  await prisma.$transaction(
    async (tx) => {
      await tx.kpiSnapshot.deleteMany({
        where: { OR: periods.map((p) => ({ periodType: p.type, periodStart: new Date(`${p.start}T00:00:00Z`) })) },
      });
      for (let i = 0; i < rows.length; i += 1000) await tx.kpiSnapshot.createMany({ data: rows.slice(i, i + 1000) });
    },
    { timeout: 30000 },
  );

  return { periods: periods.length, rows: rows.length };
}
