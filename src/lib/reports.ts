import "server-only";
import { prisma } from "@/lib/prisma";
import { formatDate } from "@/lib/format";
import type { CurrentUser } from "@/lib/auth";
import { isAdmin, isContributor, hasPermission, ledGroupsWhere } from "@/lib/permissions";
import { PERMISSION } from "@/lib/access/catalog";
import { addDays, daysOverdue, getLocalDateString, localDayStartUtc } from "@/lib/timezone";
import { timeLogRange, type TimeLogPeriod } from "@/lib/report-periods";
import { secondsSince } from "@/lib/format";
import type { Prisma } from "@/generated/prisma/client";

// Reports (PRD 8.9). Rows are scoped to the viewer just like the dashboard: Admin sees the
// whole agency; a Cluster Head their own cluster (a pod-restricted one, their pods); an
// Account/Client Services user their cluster's projects. Export to Excel/PDF is Sprint 4 —
// these are on-screen views only. One role per user keeps the scope resolution unambiguous.

const FALLBACK_LOCATION = "DUBAI";

export type ReportScope = {
  label: string;
  taskWhere: Prisma.TaskWhereInput;
  projectWhere: Prisma.ProjectWhereInput;
};

/**
 * Archived projects (Project.archivedAt set) are hidden from every report, search and
 * dashboard that keys off the report scope. Applied once here, on top of whatever
 * role-scoped where-clause the branches below produce, so no branch has to remember it.
 */
export function getReportScope(user: CurrentUser): ReportScope {
  const raw = getReportScopeRaw(user);
  return {
    label: raw.label,
    taskWhere: { AND: [raw.taskWhere, { project: { archivedAt: null } }] },
    projectWhere: { AND: [raw.projectWhere, { archivedAt: null }] },
  };
}

function getReportScopeRaw(user: CurrentUser): ReportScope {
  if (isAdmin(user)) return { label: "Agency-wide", taskWhere: {}, projectWhere: {} };

  const ch = user.roles.find((r) => r.role === "CLUSTER_HEAD");
  if (ch) {
    const cid = ch.clusterId ?? "";
    const restriction = ch.restrictedPodIds.length > 0 ? ch.restrictedPodIds : null;
    if (restriction) {
      // Pod-restricted Cluster Head: only the work in their own pod(s), wherever it runs.
      return {
        label: ch.cluster?.name ?? "Your cluster",
        taskWhere: { group: { clusterId: cid, podId: { in: restriction } } },
        projectWhere: { taskGroups: { some: { podId: { in: restriction } } } },
      };
    }
    // Unrestricted Cluster Head: the whole of any project their cluster OWNS (home cluster) —
    // including task groups run by other clusters/disciplines on it, so a cross-cluster team
    // (e.g. Design under a PD&CS-owned project) still shows — PLUS their own cluster's groups
    // wherever those contribute to other clusters' projects.
    return {
      label: ch.cluster?.name ?? "Your cluster",
      taskWhere: { OR: [{ project: { clusterId: cid } }, { group: { clusterId: cid } }] },
      projectWhere: { OR: [{ clusterId: cid }, { taskGroups: { some: { clusterId: cid } } }] },
    };
  }

  const acs = user.roles.find((r) => r.role === "ACCOUNT_CLIENT_SERVICES");
  if (acs) {
    const cid = acs.clusterId ?? "";
    // Their cluster's projects, plus any project they are the designated Account Manager of — even one that sits in
    // another cluster (e.g. Branding & Creatives in Creative Studio).
    return {
      label: acs.cluster?.name ?? "Your cluster",
      taskWhere: { OR: [{ project: { clusterId: cid } }, { project: { accountManagerId: user.id } }] },
      projectWhere: { OR: [{ clusterId: cid }, { accountManagerId: user.id }] },
    };
  }

  // Granted Reports access — the "View Reports" permission, from the user's role (Admin → Roles &
  // Permissions) or a Permission Set — for a role with no oversight branch above. Scoped to
  // the user's own cluster, mirroring the Dashboard grant. Checked before the Lead branch so a
  // granted Lead gets cluster-wide oversight (the point of the grant) rather than only their own
  // team. Uses the same "any cluster-bearing role" resolution the dashboard uses. A grantee with no
  // cluster (e.g. an Accountant) falls through — the grant is for cluster oversight, and agency-wide
  // would over-expose — landing on the fail-closed empty scope.
  if (hasPermission(user, PERMISSION.VIEW_REPORTS)) {
    const scoped = user.roles.find((r) => r.clusterId);
    if (scoped?.clusterId) {
      const cid = scoped.clusterId;
      return {
        label: scoped.cluster?.name ?? "Your cluster",
        taskWhere: { OR: [{ project: { clusterId: cid } }, { group: { clusterId: cid } }] },
        projectWhere: { OR: [{ clusterId: cid }, { taskGroups: { some: { clusterId: cid } } }] },
      };
    }
  }

  // A Lead's report scope is the Task Groups they own (across any project), so the Time Logs
  // report shows only their own team's logged time — never another discipline's.
  const lead = user.roles.find((r) => r.role === "LEAD");
  if (lead) {
    return {
      label: "Your team",
      // A Lead restricted to their own tasks (Admin setting) only reports on those.
      taskWhere: user.restrictToOwnTasks
        ? { group: ledGroupsWhere(user), OR: [{ assignedToId: user.id }, { createdById: user.id }] }
        : { group: ledGroupsWhere(user) },
      projectWhere: { taskGroups: { some: ledGroupsWhere(user) } },
    };
  }

  // Not reachable behind the report gates, but fail closed rather than leaking everything.
  return { label: "", taskWhere: { id: "__none__" }, projectWhere: { id: "__none__" } };
}

export type OverdueRow = {
  id: string;
  name: string;
  projectId: string;
  projectName: string;
  clientName: string;
  assigneeName: string | null;
  dueDate: string;
  daysLate: number;
  /** The pod (discipline) of the task's team; null for a task outside any team or in a team with no pod. */
  podId: string | null;
  podName: string | null;
};

/** Overdue tasks grouped by the project's cluster. A cluster's tasks can come from other clusters' pods (e.g. a Design
 * team on a Marketing & Strategy project), so the report's pod filter lists the pods found in each cluster's rows. */
export type OverdueCluster = { clusterId: string; clusterName: string; tasks: OverdueRow[] };

export async function getOverdueReport(user: CurrentUser): Promise<OverdueCluster[]> {
  const { taskWhere } = getReportScope(user);
  const now = new Date();

  const tasks = await prisma.task.findMany({
    where: { ...taskWhere, parentTaskId: null, status: { notIn: ["COMPLETED", "ON_HOLD"] } },
    include: {
      assignedTo: { select: { name: true, location: true } },
      project: { select: { id: true, name: true, client: { select: { name: true } }, cluster: { select: { id: true, name: true } } } },
      group: { select: { pod: { select: { id: true, name: true } } } },
    },
    orderBy: { dueDate: "asc" },
  });

  const byCluster = new Map<string, { clusterName: string; rows: OverdueRow[] }>();
  for (const t of tasks) {
    const late = daysOverdue(t.dueDate, t.assignedTo?.location ?? FALLBACK_LOCATION, now);
    if (late === null || late <= 0) continue;
    const row: OverdueRow = {
      id: t.id,
      name: t.name,
      projectId: t.projectId,
      projectName: t.project.name,
      clientName: t.project.client.name,
      assigneeName: t.assignedTo?.name ?? null,
      dueDate: formatDate(t.dueDate),
      daysLate: late,
      podId: t.group?.pod?.id ?? null,
      podName: t.group?.pod?.name ?? null,
    };
    const entry = byCluster.get(t.project.cluster.id) ?? { clusterName: t.project.cluster.name, rows: [] };
    entry.rows.push(row);
    byCluster.set(t.project.cluster.id, entry);
  }

  return Array.from(byCluster.entries())
    .map(([clusterId, { clusterName, rows }]) => ({
      clusterId,
      clusterName,
      tasks: rows.sort((a, b) => b.daysLate - a.daysLate),
    }))
    .sort((a, b) => a.clusterName.localeCompare(b.clusterName));
}

export type ClientHoursRow = {
  clientId: string;
  clientName: string;
  projectCount: number;
  totalSeconds: number;
};

export async function getTimeByClientReport(user: CurrentUser): Promise<ClientHoursRow[]> {
  const { projectWhere } = getReportScope(user);

  // In-scope projects, keyed to their client — projects with zero logged time still count
  // toward a client's project total so the roster reads completely.
  const projects = await prisma.project.findMany({
    where: projectWhere,
    select: { id: true, clientId: true, client: { select: { name: true } } },
  });
  if (projects.length === 0) return [];

  const clients = new Map<string, ClientHoursRow>();
  const projectToClient = new Map<string, string>();
  for (const p of projects) {
    projectToClient.set(p.id, p.clientId);
    const row = clients.get(p.clientId) ?? {
      clientId: p.clientId,
      clientName: p.client.name,
      projectCount: 0,
      totalSeconds: 0,
    };
    row.projectCount += 1;
    clients.set(p.clientId, row);
  }

  const logs = await prisma.timeLog.findMany({
    where: { task: { projectId: { in: projects.map((p) => p.id) } } },
    select: { durationSeconds: true, startTime: true, task: { select: { projectId: true } } },
  });
  for (const l of logs) {
    const clientId = projectToClient.get(l.task.projectId);
    if (!clientId) continue;
    const row = clients.get(clientId);
    if (!row) continue;
    row.totalSeconds += l.durationSeconds ?? secondsSince(l.startTime);
  }

  return Array.from(clients.values()).sort(
    (a, b) => b.totalSeconds - a.totalSeconds || a.clientName.localeCompare(b.clientName),
  );
}

// ---- Time Logs report (Team Leads + oversight roles) --------------------------------------
// Total logged hours per assignee → per task, filterable by project, assignee, and time
// period. Available to Leads for their own team (getReportScope), and to Admin/CH/ACS at
// their usual scope. A running timer (endTime null) counts its elapsed time so far.

export type { TimeLogPeriod } from "@/lib/report-periods";

export type TimeLogParams = {
  clientId: string;
  projectId: string;
  assigneeId: string;
  period: TimeLogPeriod;
  from: string; // yyyy-mm-dd (used when period = custom; one date alone means that day)
  to: string; // yyyy-mm-dd (used when period = custom)
};

export type TimeLogTaskRow = {
  taskId: string;
  taskName: string;
  projectId: string;
  projectName: string;
  clientName: string;
  totalSeconds: number;
};

export type TimeLogAssigneeGroup = {
  userId: string;
  userName: string;
  totalSeconds: number;
  tasks: TimeLogTaskRow[];
};

export type TimeLogReport = {
  fromLabel: string;
  toLabel: string;
  groups: TimeLogAssigneeGroup[];
  grandTotalSeconds: number;
};

/** Filter dropdowns for the Time Logs report, each already narrowed to the viewer's scope. */
/** Distinct clients across a project list, A–Z — the Client filter only offers clients that can return rows. */
function clientsOf(projects: { clientId: string; clientName: string }[]) {
  const byId = new Map<string, string>();
  for (const p of projects) byId.set(p.clientId, p.clientName);
  return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function getTimeLogFilterOptions(user: CurrentUser) {
  // A Contributor's hours report is self-only: their project options are the projects they've
  // actually logged time on, and the only "assignee" is themselves.
  if (isContributor(user)) {
    const logs = await prisma.timeLog.findMany({
      where: { userId: user.id, task: { project: { archivedAt: null } } },
      select: { task: { select: { project: { select: { id: true, name: true, client: { select: { id: true, name: true } } } } } } },
    });
    const projById = new Map<string, { name: string; clientId: string; clientName: string }>();
    for (const l of logs) {
      const c = l.task.project.client;
      projById.set(l.task.project.id, { name: l.task.project.name, clientId: c.id, clientName: c.name });
    }
    const projects = Array.from(projById, ([id, p]) => ({ id, ...p })).sort((a, b) => a.name.localeCompare(b.name));
    return { projects, clients: clientsOf(projects), assignees: [{ id: user.id, name: user.name }] };
  }

  const { taskWhere, projectWhere } = getReportScope(user);

  // Assignees = everyone currently assigned to an in-scope task, UNIONed with anyone who has
  // already logged time in scope (covers reassignments). Deriving only from time logs would
  // hide contributors who are assigned but haven't logged time yet.
  const [projects, taskAssignees, logUsers] = await Promise.all([
    prisma.project
      .findMany({
        where: projectWhere,
        select: { id: true, name: true, client: { select: { id: true, name: true } } },
        orderBy: { name: "asc" },
      })
      .then((rows) => rows.map((p) => ({ id: p.id, name: p.name, clientId: p.client.id, clientName: p.client.name }))),
    prisma.task.findMany({
      where: { ...taskWhere, assignedToId: { not: null } },
      select: { assignedToId: true, assignedTo: { select: { name: true } } },
      distinct: ["assignedToId"],
    }),
    prisma.timeLog.findMany({
      where: { task: taskWhere },
      select: { userId: true, user: { select: { name: true } } },
      distinct: ["userId"],
    }),
  ]);

  const byId = new Map<string, string>();
  for (const t of taskAssignees) if (t.assignedToId) byId.set(t.assignedToId, t.assignedTo!.name);
  for (const l of logUsers) byId.set(l.userId, l.user.name);

  const assignees = Array.from(byId.entries())
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return { projects, clients: clientsOf(projects), assignees };
}

/**
 * Resolve a period (or a custom from/to) to a time window. Days are the viewer's own calendar days: "Yesterday" for
 * someone in Dubai runs from midnight to midnight Dubai time, so work logged late in the evening or just after midnight
 * lands on the day it happened there, not on the UTC day.
 */
function resolveRange(params: TimeLogParams, location: string): { start: Date; endExclusive: Date; fromLabel: string; toLabel: string } {
  const today = getLocalDateString(location, new Date());
  const { from, to } = timeLogRange(params.period, today, params.from, params.to);
  return {
    start: localDayStartUtc(from, location),
    endExclusive: localDayStartUtc(addDays(to, 1), location),
    fromLabel: formatDate(from),
    toLabel: formatDate(to),
  };
}

export async function getTimeLogReport(user: CurrentUser, params: TimeLogParams): Promise<TimeLogReport> {
  const { start, endExclusive, fromLabel, toLabel } = resolveRange(params, user.location);

  // Hours report scoping (PRD Timesheet/Hours): a Contributor sees only their OWN logged hours;
  // Lead / Cluster Head / Admin / cluster-scoped Account Manager use their existing report scope
  // (an Account Manager's is their cluster's projects). Only getReportScope's oversight taskWhere
  // is reused — the contributor case is self-only and never touches another person's hours.
  const contributor = isContributor(user);
  const taskFilter: Prisma.TaskWhereInput = contributor
    ? { project: { archivedAt: null } }
    : getReportScope(user).taskWhere;
  const userFilter = contributor
    ? { userId: user.id }
    : params.assigneeId
      ? { userId: params.assigneeId }
      : {};

  const logs = await prisma.timeLog.findMany({
    where: {
      task: {
        AND: [
          taskFilter,
          ...(params.projectId ? [{ projectId: params.projectId }] : []),
          ...(params.clientId ? [{ project: { clientId: params.clientId } }] : []),
        ],
      },
      ...userFilter,
      startTime: { gte: start, lt: endExclusive },
    },
    select: {
      durationSeconds: true,
      startTime: true,
      userId: true,
      user: { select: { name: true } },
      task: {
        select: {
          id: true,
          name: true,
          projectId: true,
          project: { select: { name: true, client: { select: { name: true } } } },
        },
      },
    },
  });

  const groups = new Map<string, TimeLogAssigneeGroup>();
  let grandTotalSeconds = 0;

  for (const l of logs) {
    const seconds = l.durationSeconds ?? secondsSince(l.startTime);
    grandTotalSeconds += seconds;

    let group = groups.get(l.userId);
    if (!group) {
      group = { userId: l.userId, userName: l.user.name, totalSeconds: 0, tasks: [] };
      groups.set(l.userId, group);
    }
    group.totalSeconds += seconds;

    let taskRow = group.tasks.find((t) => t.taskId === l.task.id);
    if (!taskRow) {
      taskRow = {
        taskId: l.task.id,
        taskName: l.task.name,
        projectId: l.task.projectId,
        projectName: l.task.project.name,
        clientName: l.task.project.client.name,
        totalSeconds: 0,
      };
      group.tasks.push(taskRow);
    }
    taskRow.totalSeconds += seconds;
  }

  const sortedGroups = Array.from(groups.values())
    .map((g) => ({ ...g, tasks: g.tasks.sort((a, b) => b.totalSeconds - a.totalSeconds) }))
    .sort((a, b) => b.totalSeconds - a.totalSeconds || a.userName.localeCompare(b.userName));

  return { fromLabel, toLabel, groups: sortedGroups, grandTotalSeconds };
}
