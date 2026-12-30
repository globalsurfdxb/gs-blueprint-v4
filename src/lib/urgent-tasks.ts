import "server-only";
import { prisma } from "@/lib/prisma";
import { formatDate } from "@/lib/format";
import { daysOverdue } from "@/lib/timezone";
import type { CurrentUser } from "@/lib/auth";
import type { Prisma } from "@/generated/prisma/client";
import {
  canViewDashboard,
  coveredBy,
  hidesCompletedProjects,
  isAdmin,
  isAnyAccountClientServices,
  isAnyClusterHead,
  isLead,
  isSocialMediaLead,
  ledGroupsWhere,
  ownTaskWhere,
  CONTENT_POD_NAME,
  DESIGN_POD_NAME,
  SOCIAL_MEDIA_POD_NAME,
} from "@/lib/permissions";
import { getDashboardTaskScope, type DashTask } from "@/lib/dashboard";

// Urgent tasks — surfaced in the sidebar (count badge), on the dashboard and on the Urgent page, for the one role
// that needs them (canSeeUrgentTasks). All three read urgentTaskWhere below, so the badge, the dashboard card and the
// page always agree.

/**
 * Who gets the Urgent list (sidebar item, dashboard card, Urgent page): the Cluster Head whose role covers the Social
 * Media team (Ashna), whether it is limited to that team or spans the whole cluster. The same people can raise urgent
 * requests from the Content Calendar (canCreateUrgentCalendarTask), and this list is how they follow them through.
 * Nobody else gets it — not other Cluster Heads, Leads, Contributors or Admins; they still see a task's Urgent priority
 * wherever they work on it (My Tasks, My Reviews, boards, the Content Calendar). The Team Leads the requests concern see
 * those requests on their dashboard instead (getUrgentRequestsForLead below).
 */
export async function canSeeUrgentTasks(user: CurrentUser): Promise<boolean> {
  // The pods each Cluster Head role covers: the ones it is limited to, or every pod in its cluster.
  const covered = user.roles.flatMap((r): Prisma.PodWhereInput[] => {
    if (r.role !== "CLUSTER_HEAD" || !r.clusterId) return [];
    return [r.restrictedPodIds.length > 0 ? { id: { in: r.restrictedPodIds } } : { clusterId: r.clusterId }];
  });
  if (covered.length === 0) return false;
  return (await prisma.pod.count({ where: { name: SOCIAL_MEDIA_POD_NAME, OR: covered } })) > 0;
}

// Agency HQ day for an unassigned task's "days late" (no assignee location to key off) — same as the dashboards.
const FALLBACK_LOCATION = "DUBAI";

/** A task is urgent when its priority is Urgent, or it was raised as an Urgent task from the Content Calendar
 * (those always start at Urgent priority; the flag is checked too in case the priority was edited later). */
const IS_URGENT: Prisma.TaskWhereInput = { OR: [{ priority: "URGENT" }, { isUrgent: true }] };

/**
 * The open urgent tasks this person should see — never a task they couldn't open (see canViewTask):
 *  - their own: assigned to them, or created by them (they follow work they handed out), and the same for a Lead they co-lead with;
 *  - a Lead's teams: every task in the groups they lead, plus a Social Media Lead's calendar urgent tasks
 *    (the same reach as the Lead dashboard);
 *  - an oversight viewer (Admin, Cluster Head, or Account/Client Services with the Dashboard): the dashboard's own
 *    task scope. A Lead or Contributor granted the Dashboard is left out of this — the grant shows them cluster
 *    figures, but they can't open teammates' tasks, so their list stays to their own and their team's work.
 * An Admin-restricted "own tasks only" user sees only their own. Completed tasks drop out; On Hold ones stay
 * (still urgent, just blocked).
 */
export function urgentTaskWhere(user: CurrentUser): Prisma.TaskWhereInput {
  const reach: Prisma.TaskWhereInput[] = [ownTaskWhere(user)];

  if (!user.restrictToOwnTasks) {
    if (isLead(user)) {
      reach.push({ parentTaskId: null, group: ledGroupsWhere(user) });
      reach.push({
        parentTaskId: null,
        isUrgent: true,
        project: { taskGroups: { some: { ...ledGroupsWhere(user), pod: { name: SOCIAL_MEDIA_POD_NAME } } } },
      });
    }

    // Top-level only for oversight, matching the dashboard (subtasks are personal breakdowns).
    const oversees = isAdmin(user) || isAnyClusterHead(user) || isAnyAccountClientServices(user);
    if (oversees && canViewDashboard(user)) {
      reach.push({ parentTaskId: null, ...getDashboardTaskScope(user) });
    }
  }

  return {
    AND: [IS_URGENT, { OR: reach }],
    status: { not: "COMPLETED" },
    project: {
      archivedAt: null,
      // Leads/Contributors don't see work under a Completed project (same rule as My Tasks).
      ...(hidesCompletedProjects(user) ? { status: { not: "COMPLETED" as const } } : {}),
    },
  };
}

/** Sidebar badge: how many open urgent tasks this person has in scope (0 for anyone without the Urgent list). */
export async function countUrgentTasks(user: CurrentUser) {
  if (!(await canSeeUrgentTasks(user))) return 0;
  return prisma.task.count({ where: urgentTaskWhere(user) });
}

export type UrgentTask = DashTask & {
  assignedToMe: boolean;
  /** Raised as an Urgent task from the Content Calendar (vs. a task set to Urgent priority). */
  fromCalendar: boolean;
};

/** The open urgent tasks in scope, earliest due first (so overdue ones lead). Null for anyone without the Urgent
 * list (see canSeeUrgentTasks): nothing to show, not even an empty card. */
export async function getUrgentTasks(user: CurrentUser): Promise<UrgentTask[] | null> {
  if (!(await canSeeUrgentTasks(user))) return null;
  return loadUrgentTasks(user, urgentTaskWhere(user));
}

/** The teams in the Social Media Cluster Head's urgent-request flow: Social Media plans the post, and each request
 * goes to the project's Content and/or Design team. */
const URGENT_FLOW_PODS = [SOCIAL_MEDIA_POD_NAME, CONTENT_POD_NAME, DESIGN_POD_NAME];

/**
 * The respective Team Leads of the Social Media Cluster Head's urgent requests (raised from the Content Calendar, see
 * createUrgentCalendarTask) see the open ones on their dashboard:
 *  - the Lead (or co-Lead) of each team a request was sent to — Content or Design — whichever teammate it's with now;
 *  - the project's Social Media Lead, who follows every request raised from their calendar.
 * Only those requests (the isUrgent flag), not every Urgent-priority task. Null for anyone who doesn't lead a Social
 * Media, Content or Design team: no card at all. A Lead an Admin restricted to their own tasks sees only theirs.
 */
export async function getUrgentRequestsForLead(user: CurrentUser): Promise<UrgentTask[] | null> {
  if (!isLead(user)) return null;
  const leadsFlowTeam = await prisma.taskGroup.count({
    where: { ...ledGroupsWhere(user), pod: { name: { in: URGENT_FLOW_PODS } } },
  });
  if (leadsFlowTeam === 0) return null;

  const reach: Prisma.TaskWhereInput[] = [...coveredBy(user, "assignedToId")];
  if (!user.restrictToOwnTasks) {
    reach.push({ group: ledGroupsWhere(user) });
    // Only a Social Media Lead (by pod) can open the Content / Design tasks on their projects (canViewTask), so a co-Lead
    // of a Social Media team from another pod follows only the requests sent to teams they lead.
    if (isSocialMediaLead(user)) {
      reach.push({ project: { taskGroups: { some: { ...ledGroupsWhere(user), pod: { name: SOCIAL_MEDIA_POD_NAME } } } } });
    }
  }
  return loadUrgentTasks(user, {
    isUrgent: true,
    parentTaskId: null,
    status: { not: "COMPLETED" },
    OR: reach,
    project: { archivedAt: null, status: { not: "COMPLETED" } },
  });
}

async function loadUrgentTasks(user: CurrentUser, where: Prisma.TaskWhereInput): Promise<UrgentTask[]> {
  const now = new Date();
  const tasks = await prisma.task.findMany({
    where,
    include: {
      assignedTo: { select: { name: true, location: true } },
      project: { select: { name: true, client: { select: { name: true } } } },
    },
    orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
  });

  return tasks.map((t) => ({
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
    assignedToMe: t.assignedToId === user.id,
    fromCalendar: t.isUrgent,
  }));
}
