import "server-only";
import { prisma } from "@/lib/prisma";
import { formatDate } from "@/lib/format";
import { daysOverdue } from "@/lib/timezone";
import type { CurrentUser } from "@/lib/auth";
import type { Prisma } from "@/generated/prisma/client";
import {
  canViewDashboard,
  hidesCompletedProjects,
  isAdmin,
  isAnyAccountClientServices,
  isAnyClusterHead,
  isLead,
  ledGroupsWhere,
  SOCIAL_MEDIA_POD_NAME,
} from "@/lib/permissions";
import { getDashboardTaskScope, type DashTask } from "@/lib/dashboard";

// Urgent tasks — surfaced in the sidebar (count badge), on the dashboard and on the Urgent page, for the one role
// that needs them (canSeeUrgentTasks). All three read urgentTaskWhere below, so the badge, the dashboard card and the
// page always agree.

/**
 * Who gets the Urgent list (sidebar item, dashboard card, Urgent page): the Cluster Head whose role is limited to the
 * Social Media team (Ashna). She raises urgent requests from the Content Calendar, and this list is how she follows
 * them through. Nobody else gets it — not other Cluster Heads, Leads, Contributors or Admins; they still see a task's
 * Urgent priority wherever they work on it (My Tasks, My Reviews, boards, the Content Calendar).
 */
export async function canSeeUrgentTasks(user: CurrentUser): Promise<boolean> {
  const restrictedPodIds = user.roles.flatMap((r) => (r.role === "CLUSTER_HEAD" ? r.restrictedPodIds : []));
  if (restrictedPodIds.length === 0) return false;
  return (await prisma.pod.count({ where: { id: { in: restrictedPodIds }, name: SOCIAL_MEDIA_POD_NAME } })) > 0;
}

// Agency HQ day for an unassigned task's "days late" (no assignee location to key off) — same as the dashboards.
const FALLBACK_LOCATION = "DUBAI";

/** A task is urgent when its priority is Urgent, or it was raised as an Urgent task from the Content Calendar
 * (those always start at Urgent priority; the flag is checked too in case the priority was edited later). */
const IS_URGENT: Prisma.TaskWhereInput = { OR: [{ priority: "URGENT" }, { isUrgent: true }] };

/**
 * The open urgent tasks this person should see — never a task they couldn't open (see canViewTask):
 *  - their own: assigned to them, or created by them (they follow work they handed out);
 *  - a Lead's teams: every task in the groups they lead, plus a Social Media Lead's calendar urgent tasks
 *    (the same reach as the Lead dashboard);
 *  - an oversight viewer (Admin, Cluster Head, or Account/Client Services with the Dashboard): the dashboard's own
 *    task scope. A Lead or Contributor granted the Dashboard is left out of this — the grant shows them cluster
 *    figures, but they can't open teammates' tasks, so their list stays to their own and their team's work.
 * An Admin-restricted "own tasks only" user sees only their own. Completed tasks drop out; On Hold ones stay
 * (still urgent, just blocked).
 */
export function urgentTaskWhere(user: CurrentUser): Prisma.TaskWhereInput {
  const reach: Prisma.TaskWhereInput[] = [{ assignedToId: user.id }, { createdById: user.id }];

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
  const now = new Date();
  const tasks = await prisma.task.findMany({
    where: urgentTaskWhere(user),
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
