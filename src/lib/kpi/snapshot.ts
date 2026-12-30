import "server-only";
import { prisma } from "@/lib/prisma";
import { loadUsersForAccessChecks } from "@/lib/auth";
import { isStuck, recentActivity } from "@/lib/stuck";
import { isLeadOfGroup } from "@/lib/permissions";
import { addDays, getLocalDateString } from "@/lib/timezone";
import { calculateKpis, type KpiResult, type KpiTask } from "@/lib/kpi/calculate";
import { BUG_KPIS, isBugKpi, KPI_CATALOG, KPI_KEYS, PROJECT_KPI_CATALOG, PROJECT_KPI_KEYS, type AnyKpiKey, type KpiDef } from "@/lib/kpi/catalog";
import { AGENCY_LOCATION, periodOf, periodsBetween, type KpiPeriod } from "@/lib/kpi/periods";
import { calculateProjectKpis, postsOf, type KpiSprint, type ProjectWork } from "@/lib/kpi/project-calculate";
import { recordSprintResults } from "@/lib/kpi/sprint-results";
import type { KpiSubjectType, Prisma } from "@/generated/prisma/client";

export const AGENCY_SUBJECT = "all";

// How far back KPIs without any figures yet are filled in, where they can be worked out for the past.
const FIRST_RUN_DAYS = 91;

// Released at different times: whichever of these has no figures yet gets its past filled in. The bug KPIs came for teams
// and projects first, so theirs is looked up by person.
const RELEASES: { keys: AnyKpiKey[]; measured?: KpiSubjectType }[] = [
  { keys: KPI_KEYS.filter((k) => k !== "TASK_CYCLE_TIME") },
  { keys: ["TASK_CYCLE_TIME"] },
  { keys: PROJECT_KPI_CATALOG.filter((k) => !isBugKpi(k)).map((k) => k.key) },
  { keys: BUG_KPIS.map((k) => k.key), measured: "PERSON" },
];

const utcDay = (day: string) => new Date(`${day}T00:00:00Z`);

/**
 * Work out every KPI for every person, team, Lead, project, cluster and the agency, and store the figures. Covers the
 * current week and month, plus yesterday's when a new one has just begun, so each period gets its final figures once it is
 * over. Rerunning replaces a period's rows.
 *
 * Overdue and stuck work describe the open tasks right now, so they are left out of past periods that are filled in later.
 * Subtasks and archived projects are left out, as on the dashboard.
 */
export async function takeKpiSnapshot(now = new Date()): Promise<{ periods: number; rows: number }> {
  const today = getLocalDateString(AGENCY_LOCATION, now);
  const yesterday = addDays(today, -1);

  const live = (["WEEK", "MONTH"] as const).flatMap((type) => periodsBetween(type, yesterday, today));
  const have = await prisma.kpiSnapshot.groupBy({ by: ["kpi", "subjectType"] });
  const fillIn = RELEASES.flatMap(({ keys, measured }) =>
    have.some((h) => keys.some((k) => k === h.kpi) && (!measured || h.subjectType === measured)) ? [] : keys,
  );
  const isLive = (p: KpiPeriod) => live.some((l) => l.type === p.type && l.start === p.start);
  const past = fillIn.length > 0
    ? (["WEEK", "MONTH"] as const)
        .flatMap((type) => periodsBetween(type, periodOf(type, addDays(today, -FIRST_RUN_DAYS)).start, yesterday))
        .filter((p) => !isLive(p))
    : [];
  const periods = [...past, ...live];
  const earliest = periods.reduce((min, p) => (p.start < min ? p.start : min), today);

  await recordSprintResults(now);

  const [tasks, groups, leads, calendarTasks, sprintResults, budgets, loggedDays] = await Promise.all([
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
    prisma.task.findMany({
      where: {
        parentTaskId: null,
        project: { archivedAt: null },
        isUrgent: false,
        contentTypeId: { not: null },
        publishDate: { gte: utcDay(earliest), lt: utcDay(today) },
      },
      select: {
        id: true,
        projectId: true,
        publishDate: true,
        pairedContentTaskId: true,
        calendarApprovedAt: true,
        successorTask: { select: { id: true } },
      },
    }),
    prisma.sprintResult.findMany({
      where: { sprint: { project: { archivedAt: null }, endDate: { gte: utcDay(earliest) } } },
      include: { sprint: { select: { projectId: true, endDate: true } } },
    }),
    prisma.project.findMany({
      where: { archivedAt: null, maxAllocatedHours: { gt: 0 } },
      select: { id: true, status: true, createdAt: true, maxAllocatedHours: true, hoursAllocationType: true },
    }),
    // Finished time logs of the projects with a budget, by Dubai day (UTC+4). Subtask hours are hours too.
    prisma.$queryRaw<{ projectId: string; day: string; seconds: number }[]>`
      SELECT t.project_id AS "projectId", to_char(l.start_time + interval '4 hours', 'YYYY-MM-DD') AS day, SUM(l.duration_seconds)::float8 AS seconds
      FROM time_logs l JOIN tasks t ON t.id = l.task_id JOIN projects p ON p.id = t.project_id
      WHERE l.duration_seconds IS NOT NULL AND p.max_allocated_hours > 0 AND p.archived_at IS NULL
      GROUP BY 1, 2`,
  ]);

  const groupById = new Map(groups.map((g) => [g.id, g]));
  // Named Leads and co-Leads alike, by the same rule as every "Lead of this group" check in the app.
  const leadsOfGroup = new Map(groups.map((g) => [g.id, leads.filter((u) => isLeadOfGroup(u, g)).map((u) => u.id)]));

  const subjects = new Map<string, { type: KpiSubjectType; id: string } & ProjectWork>();
  const subjectOf = (type: KpiSubjectType, id: string) => {
    const key = `${type}:${id}`;
    const subject = subjects.get(key) ?? { type, id, tasks: [], posts: [], sprints: [], budget: null };
    subjects.set(key, subject);
    return subject;
  };
  const add = (type: KpiSubjectType, id: string | null | undefined, task: KpiTask) => {
    if (id) subjectOf(type, id).tasks.push(task);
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
  for (const post of postsOf(calendarTasks, AGENCY_LOCATION)) {
    subjectOf("PROJECT", post.task.projectId).posts.push(post);
    subjectOf("AGENCY", AGENCY_SUBJECT).posts.push(post);
  }
  for (const r of sprintResults) {
    const result: KpiSprint = { endDate: r.sprint.endDate.toISOString().slice(0, 10), completed: r.completed, total: r.total };
    subjectOf("PROJECT", r.sprint.projectId).sprints.push(result);
    subjectOf("AGENCY", AGENCY_SUBJECT).sprints.push(result);
    if (r.podId) subjectOf("TEAM", r.podId).sprints.push(result);
  }
  const secondsByDay = new Map<string, Map<string, number>>();
  for (const l of loggedDays) secondsByDay.set(l.projectId, (secondsByDay.get(l.projectId) ?? new Map()).set(l.day, l.seconds));
  for (const p of budgets) {
    subjectOf("PROJECT", p.id).budget = {
      hours: Number(p.maxAllocatedHours),
      monthly: p.hoursAllocationType === "MONTHLY",
      closed: p.status === "COMPLETED" || p.status === "CANCELLED",
      createdOn: getLocalDateString(AGENCY_LOCATION, p.createdAt),
      secondsByDay: secondsByDay.get(p.id) ?? new Map(),
    };
  }

  const rows: Prisma.KpiSnapshotCreateManyInput[] = [];
  for (const period of periods) {
    const wanted = isLive(period) ? null : new Set(fillIn);
    const keysOf = (kpis: KpiDef[]) => kpis.filter((k) => !wanted || (wanted.has(k.key) && !k.pointInTime)).map((k) => k.key);
    const keys = [...keysOf(KPI_CATALOG), ...keysOf(PROJECT_KPI_CATALOG)];
    for (const s of subjects.values()) {
      // Whatever a subject has nothing of, such as a person's budget or sprints, comes out as null and is not stored.
      const results: Record<AnyKpiKey, KpiResult> = { ...calculateKpis(s.tasks, period, now), ...calculateProjectKpis(s, period, now) };
      for (const key of keys) {
        const { value, numerator, denominator } = results[key];
        if (value === null) continue;
        rows.push({
          kpi: key,
          subjectType: s.type,
          subjectId: s.id,
          periodType: period.type,
          periodStart: utcDay(period.start),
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
        where: {
          OR: [
            // Figures of a KPI that no longer exists.
            { kpi: { notIn: [...KPI_KEYS, ...PROJECT_KPI_KEYS] } },
            ...periods.map((p) => ({
              periodType: p.type,
              periodStart: utcDay(p.start),
              ...(isLive(p) ? {} : { kpi: { in: fillIn } }),
            })),
          ],
        },
      });
      for (let i = 0; i < rows.length; i += 1000) await tx.kpiSnapshot.createMany({ data: rows.slice(i, i + 1000) });
    },
    { timeout: 30000 },
  );

  return { periods: periods.length, rows: rows.length };
}
