import "server-only";
import { prisma } from "@/lib/prisma";
import { formatDate } from "@/lib/format";
import type { CurrentUser } from "@/lib/auth";
import { daysOverdue } from "@/lib/timezone";
import { isStuck, recentActivity } from "@/lib/stuck";
import { ledGroupsWhere, SOCIAL_MEDIA_POD_NAME } from "@/lib/permissions";
import type { DashTask } from "@/lib/dashboard";
import type { Prisma } from "@/generated/prisma/client";

// The Lead's own operational view (a lean counterpart to the Admin/Cluster Head oversight
// dashboard, PRD 8.8). Scoped to the Task Groups this user personally leads, aggregated
// across every project — the cross-project roll-up of their pod's work they can't get from
// My Tasks (their own work) or My Reviews (their action queue) alone.

const FALLBACK_LOCATION = "DUBAI";

export type TeamMemberLoad = {
  id: string;
  name: string;
  open: number;
  inProgress: number;
  overdue: number;
};

export type LeadDashboardData = {
  hasGroups: boolean;
  reviewCount: number;
  unassignedCount: number;
  flaggedCount: number;
  overdueTasks: DashTask[];
  bottlenecks: DashTask[];
  revisionTasks: DashTask[];
  team: TeamMemberLoad[];
};

/**
 * The open top-level tasks a Lead tracks: their groups' work and, for a Social Media Lead, their calendar and urgent tasks.
 * Shared with the "All open" list in My Reviews, which the Team Workload bars open.
 */
export async function leadOpenTasksWhere(user: CurrentUser): Promise<Prisma.TaskWhereInput> {
  // A Social Media Lead's Content Calendar entries are tasks in the Content group (someone else's), but they are her
  // work to track, so they roll up here too.
  const calendarProjectIds = (
    await prisma.taskGroup.findMany({
      where: { ...ledGroupsWhere(user), pod: { name: SOCIAL_MEDIA_POD_NAME } },
      select: { projectId: true },
    })
  ).map((g) => g.projectId);
  return {
    AND: [
      {
        OR: [
          { group: ledGroupsWhere(user) },
          { projectId: { in: calendarProjectIds }, publishDate: { not: null }, contentTypeId: { not: null } },
          // Urgent tasks raised for her projects' Content / Design teams (these may carry no Content Type).
          { projectId: { in: calendarProjectIds }, isUrgent: true },
        ],
      },
      // A Lead an Admin has restricted to their own tasks only rolls up their own work.
      user.restrictToOwnTasks ? { OR: [{ assignedToId: user.id }, { createdById: user.id }] } : {},
    ],
    // Subtasks are a private breakdown for one person (PRD 8.2), not group deliverables to track here.
    parentTaskId: null,
    status: { not: "COMPLETED" },
    // Completed projects are hidden from a Lead's day-to-day view.
    project: { status: { not: "COMPLETED" } },
  };
}

export async function getLeadDashboardData(user: CurrentUser): Promise<LeadDashboardData> {
  const now = new Date();

  const groups = await prisma.taskGroup.findMany({
    where: ledGroupsWhere(user),
    select: { id: true, podId: true, clusterId: true },
  });

  const empty: LeadDashboardData = {
    hasGroups: false,
    reviewCount: 0,
    unassignedCount: 0,
    flaggedCount: 0,
    overdueTasks: [],
    bottlenecks: [],
    revisionTasks: [],
    team: [],
  };
  if (groups.length === 0) return empty;

  const podIds = groups.map((g) => g.podId).filter((id): id is string => id !== null);

  const tasks = await prisma.task.findMany({
    where: await leadOpenTasksWhere(user),
    include: {
      assignedTo: { select: { id: true, name: true, location: true } },
      project: { select: { name: true, client: { select: { name: true } } } },
      ...recentActivity(now),
    },
    orderBy: { dueDate: "asc" },
  });

  const toDashTask = (t: (typeof tasks)[number]): DashTask => ({
    id: t.id,
    projectId: t.projectId,
    name: t.name,
    projectName: t.project.name,
    clientName: t.project.client.name,
    assigneeName: t.assignedTo?.name ?? null,
    dueDate: formatDate(t.dueDate),
    status: t.status,
    taskType: t.taskType,
    revisionCount: t.revisionCount,
    daysLate: daysOverdue(t.dueDate, t.assignedTo?.location ?? FALLBACK_LOCATION, now),
  });

  const overdueTasks: DashTask[] = [];
  const bottlenecks: DashTask[] = [];
  const revisionTasks: DashTask[] = [];
  let reviewCount = 0;
  let unassignedCount = 0;
  let flaggedCount = 0;

  // Per-assignee tallies for the Team Workload widget — the piece that's genuinely
  // Lead-specific: who's carrying how much, and who's free to take the next handoff.
  const loadByUser = new Map<string, TeamMemberLoad>();
  const bumpLoad = (id: string, name: string, over: boolean, inProg: boolean) => {
    const row = loadByUser.get(id) ?? { id, name, open: 0, inProgress: 0, overdue: 0 };
    row.open += 1;
    if (inProg) row.inProgress += 1;
    if (over) row.overdue += 1;
    loadByUser.set(id, row);
  };

  for (const t of tasks) {
    const d = toDashTask(t);
    const isLate = d.daysLate !== null && d.daysLate > 0;

    if (t.status === "REVIEW") reviewCount += 1;
    if (t.assignedToId === null) unassignedCount += 1;
    if (t.revisionCount >= 2) flaggedCount += 1;
    if (t.status !== "ON_HOLD" && isLate) overdueTasks.push(d);
    if (isStuck(t, now)) bottlenecks.push(d);
    if (t.revisionCount >= 1) revisionTasks.push(d);
    if (t.assignedTo) bumpLoad(t.assignedTo.id, t.assignedTo.name, isLate, t.status === "IN_PROGRESS");
  }
  revisionTasks.sort((a, b) => b.revisionCount - a.revisionCount);

  // Team roster = the pod members behind these groups, so people with zero open work still
  // show (capacity at a glance), not only those who currently hold a task.
  if (podIds.length > 0 && !user.restrictToOwnTasks) {
    const members = await prisma.userRole.findMany({
      where: { podId: { in: podIds }, role: { in: ["CONTRIBUTOR", "LEAD"] }, user: { isActive: true } },
      include: { user: { select: { id: true, name: true } } },
      distinct: ["userId"],
    });
    for (const m of members) {
      if (!loadByUser.has(m.user.id)) {
        loadByUser.set(m.user.id, { id: m.user.id, name: m.user.name, open: 0, inProgress: 0, overdue: 0 });
      }
    }
  }

  const team = Array.from(loadByUser.values()).sort(
    (a, b) => b.open - a.open || a.name.localeCompare(b.name),
  );

  return { hasGroups: true, reviewCount, unassignedCount, flaggedCount, overdueTasks, bottlenecks, revisionTasks, team };
}
