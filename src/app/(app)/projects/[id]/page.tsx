import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import type { CurrentUser } from "@/lib/auth";
import {
  canViewProject,
  canManageTaskGroups,
  canAttachLeadRole,
  canManageThisGroup,
  canEditProjectInCluster,
  canViewMaxAllocatedHours,
  canViewAllProjectGroups,
  canOverseeGroup,
  canCreateTaskInGroup,
  canViewGroupTimeRollup,
  canViewProjectTimeRollup,
  canAssignAccountManager,
  canAssignDependencyTracker,
  canManageSprints,
  canManageBugSprints,
  canAssignAnyoneInGroup,
  canAssignBugToBugSprint,
  canSetTeamCapacity,
  canManageMilestones,
  canManageProjectTeam,
  canManageProjectPages,
  getEligibleAccountManagers,
  getEligibleDependencyTrackers,
  isAdmin,
  isProjectSocialMediaLead,
  isCalendarPipelinePod,
  canSelfCreateInGroup,
  isLeadOfGroup,
  ownTeamWorksOn,
} from "@/lib/permissions";
import { isCompletionTrackedPod, computeGroupCompletion } from "@/lib/completion";
import { CompletionSection } from "./completion-section";
import { prisma } from "@/lib/prisma";
import { formatDate } from "@/lib/format";
import { isCoLeadCandidate } from "@/lib/co-leads";
import {
  updateProject,
  attachTaskGroup,
  removeTaskGroup,
  addCoLead,
  removeCoLead,
  archiveProject,
  unarchiveProject,
  deleteProject,
} from "@/lib/actions/projects";
import { ArchiveProjectButton } from "./archive-project-button";
import { DeleteProjectForm } from "./delete-project-form";
import { DeleteProjectDialog } from "../delete-project-dialog";
import { CopyLinkButton } from "@/components/copy-link-button";
import { ProjectTeamDialog } from "../project-team-dialog";
import { ProjectPagesSection } from "./project-pages-section";
import { addProjectPages, updateProjectPage, deleteProjectPage } from "@/lib/actions/project-pages";
import { UnarchiveProjectButton } from "../unarchive-project-button";
import {
  addProjectAttachment,
  editProjectAttachment,
  deleteProjectAttachment,
} from "@/lib/actions/project-attachments";
import { formatDuration, secondsSince } from "@/lib/format";
import { daysOverdue } from "@/lib/timezone";
import { addTasksToSprint, createSprint, updateSprint, setSprintStatus } from "@/lib/actions/sprints";
import { addBugsToBugSprint, createBugSprint, deleteBugSprint, updateBugSprint } from "@/lib/actions/bug-sprints";
import { bugCountsOf, bugSprintTiming } from "@/lib/bug-sprints";
import { assignBugsInBulk } from "@/lib/actions/bug-assign";
import { getGroupAssigneePool } from "@/lib/task-assignment";
import { statusLabel } from "@/lib/bug";
import { sprintTemplateTeams } from "@/lib/task-templates";
import { setTeamCapacity } from "@/lib/actions/team-capacity";
import { createMilestone, updateMilestone, toggleMilestone, reorderMilestone, deleteMilestone } from "@/lib/actions/milestones";
import { MilestonesSection } from "./milestones-section";
import { ProjectEditForm } from "./project-edit-form";
import { TaskGroupsSection } from "./task-groups-section";
import { SprintsSection } from "./sprints-section";
import { BugsSection, type BugSprintRow } from "./bugs-section";
import { TaskViews, type ViewTask } from "@/components/task-views";
import { countSprintTasks, groupInScope, sprintCountsFor } from "@/lib/sprint-dashboard";
import { getBugAccess } from "@/lib/bug-access";
import { TaskDrawerProvider } from "@/components/task-drawer";
import { ProjectAttachmentsSection } from "./attachments-section";
import { ProjectStatusChip } from "@/components/status-chip";

/**
 * Sorts a project's visible Task Groups so the ones most relevant to the logged-in user
 * surface first: their own Lead-owned group, then a group matching their pod or cluster
 * scope (covers Contributors and pod-restricted Cluster Heads too), then everything else
 * in its original (attach) order. Applies uniformly regardless of role — cluster, pod, or
 * Lead login all get their own group(s) surfaced first.
 */
/** Shared row shape for both grouped and ungrouped task tables — Due Date, Priority,
 * Status, Revisions, and how many days late the assignee's own local calendar day is
 * past the due date (PRD 9.5: computed per-assignee timezone, not server/viewer time). */
type RowInput = {
  id: string;
  name: string;
  status: string;
  priority: string;
  dueDate: Date;
  revisionCount: number;
  taskType: string;
  assignedToId: string | null;
  assignedTo: { name: string; location: string } | null;
  createdBy?: { name: string } | null;
  subtasks?: RowInput[];
};

type GroupTaskRow = {
  id: string;
  name: string;
  status: string;
  priority: string;
  dueDate: string;
  revisionCount: number;
  taskType: string;
  assigneeId: string | null;
  assigneeName: string | null;
  createdByName: string | null;
  daysOverdue: number | null;
  isTimerRunning: boolean;
  subtasks: GroupTaskRow[];
};

function toGroupTaskRow(t: RowInput, now: Date, runningTaskIds: Set<string>): GroupTaskRow {
  return {
    id: t.id,
    name: t.name,
    status: t.status,
    priority: t.priority,
    dueDate: formatDate(t.dueDate),
    revisionCount: t.revisionCount,
    taskType: t.taskType,
    assigneeId: t.assignedToId,
    assigneeName: t.assignedTo?.name ?? null,
    createdByName: t.createdBy?.name ?? null,
    // A Completed task is historical record — "days late" no longer means anything once
    // it's done, so the badge is scoped to still-open work only (My Tasks doesn't need
    // this guard since it excludes Completed entirely, but Task Group view shows every status).
    daysOverdue: t.status === "COMPLETED" ? null : daysOverdue(t.dueDate, t.assignedTo?.location, now),
    isTimerRunning: runningTaskIds.has(t.id),
    subtasks: (t.subtasks ?? []).map((s) => toGroupTaskRow(s, now, runningTaskIds)),
  };
}

// A task as the Kanban/Calendar renderers need it. Built from the SAME visible task set the
// list uses (subtasks flattened), so all three views are scoped identically. dueKey uses the
// UTC calendar components — the same basis formatDate displays — so a card lands on the
// calendar day matching its shown Due Date.
function toViewTask(
  t: {
    id: string;
    name: string;
    status: string;
    onHoldFromStatus: string | null;
    taskType: string;
    priority: string;
    revisionCount: number;
    dueDate: Date;
    assignedTo: { name: string } | null;
    createdBy?: { name: string } | null;
    sprint?: { status: string } | null;
    sprintId?: string | null;
    groupId?: string | null;
  },
  projectId: string,
  runningTaskIds: Set<string>,
): ViewTask {
  return {
    id: t.id,
    projectId,
    sprintId: t.sprintId ?? null,
    name: t.name,
    status: t.status,
    onHoldFromStatus: t.onHoldFromStatus ?? null,
    taskType: t.taskType,
    priority: t.priority,
    revisionCount: t.revisionCount,
    assigneeName: t.assignedTo?.name ?? null,
    createdByName: t.createdBy?.name ?? null,
    isTimerRunning: runningTaskIds.has(t.id),
    inActiveSprint: t.sprint?.status === "ACTIVE",
    dueKey: `${t.dueDate.getUTCFullYear()}-${String(t.dueDate.getUTCMonth() + 1).padStart(2, "0")}-${String(t.dueDate.getUTCDate()).padStart(2, "0")}`,
    dueLabel: formatDate(t.dueDate),
  };
}

function groupRelevance(
  user: CurrentUser,
  group: { id: string; leadUserId: string; podId: string | null; clusterId: string | null },
) {
  if (isLeadOfGroup(user, group)) return 0;
  const ownRole = user.roles[0];
  if (ownRole?.podId && ownRole.podId === group.podId) return 1;
  if (ownRole && !ownRole.podId && ownRole.clusterId === group.clusterId) return 2;
  return 3;
}

export default async function ProjectDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sprint?: string; tab?: string; bugSprint?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const now = new Date();
  const { id } = await params;
  const { sprint: sprintParam, tab: tabParam, bugSprint: bugSprintParam } = await searchParams;
  const project = await prisma.project.findUnique({
    where: { id },
    include: {
      client: true,
      serviceType: true,
      cluster: true,
      accountManager: true,
      dependencyTracker: true,
      taskGroups: {
        include: {
          lead: {
            include: {
              // Co-Lead links: Leads who co-lead every team this Lead leads (set in Users & Roles).
              coLeadLinksAsLead: {
                include: {
                  coLead: {
                    select: { id: true, name: true, isActive: true, roles: { select: { role: true, podId: true, clusterId: true } } },
                  },
                },
                orderBy: { createdAt: "asc" },
              },
            },
          },
          pod: true,
          coLeads: {
            include: { user: { select: { id: true, name: true, isActive: true, roles: { select: { role: true } } } } },
            orderBy: { createdAt: "asc" },
          },
        },
        orderBy: { createdAt: "asc" },
      },
      attachments: { include: { addedBy: true }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!project) notFound();

  let deleteSummary = "";
  if (isAdmin(user)) {
    const [counts, timeLogCount] = await Promise.all([
      prisma.project.findUnique({
        where: { id },
        select: {
          _count: {
            select: { tasks: true, sprints: true, taskGroups: true, milestones: true, attachments: true, monthlyBriefs: true },
          },
        },
      }),
      prisma.timeLog.count({ where: { task: { projectId: id } } }),
    ]);
    const c = counts?._count;
    deleteSummary = c
      ? `${c.tasks} tasks, ${timeLogCount} time logs, ${c.sprints} sprints, ${c.taskGroups} task groups, ${c.milestones} milestones, ${c.attachments} project links and ${c.monthlyBriefs} monthly briefs, plus their comments, attachments and notifications`
      : "";
  }

  if (!(await canViewProject(user, project))) {
    redirect("/projects");
  }

  const isOversight = canViewAllProjectGroups(user, project);
  const canAttachGroups = canManageTaskGroups(user, project);
  // The project's own Social Media Lead planned the Content Calendar, so they also get
  // read oversight into the Content/Design tasks it generates on this same project.
  const socialMediaOversight = await isProjectSocialMediaLead(user, project.id);

  const [serviceTypes, clusterOptions, accountManagers, dependencyTrackers, allLeadRoles, topLevelTasks, timeLogs, runningLogs] = await Promise.all([
    prisma.serviceType.findMany({ orderBy: { name: "asc" } }),
    isAdmin(user) ? prisma.cluster.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }) : Promise.resolve([]),
    getEligibleAccountManagers(),
    getEligibleDependencyTrackers(),
    canAttachGroups
      ? prisma.userRole.findMany({
          where: { role: "LEAD" },
          include: { user: true, cluster: true, pod: true },
          orderBy: { user: { name: "asc" } },
        })
      : Promise.resolve([]),
    prisma.task.findMany({
      where: { projectId: project.id, parentTaskId: null },
      // Subtasks nest under their parent (PRD 8.2.3) — never a flattened top-level row.
      include: {
        assignedTo: true,
        createdBy: { select: { name: true } },
        sprint: { select: { status: true } },
        subtasks: { include: { assignedTo: true, createdBy: { select: { name: true } }, sprint: { select: { status: true } } }, orderBy: { createdAt: "asc" } },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.timeLog.findMany({
      where: { task: { projectId: project.id } },
      select: { durationSeconds: true, startTime: true, task: { select: { groupId: true } } },
    }),
    // Tasks (or subtasks) where the VIEWER has a timer running — surfaced in the list view (PRD 8.2.3). Other
    // people's running timers are not shown, so only the person who started a timer sees its badge.
    prisma.timeLog.findMany({
      where: { endTime: null, userId: user.id, task: { projectId: project.id } },
      select: { taskId: true },
    }),
  ]);

  const runningTaskIds = new Set(runningLogs.map((l) => l.taskId));

  // Sprint Workflow (PRD 8.14) — surfaced only when a Sprint-enabled discipline (pod) is on
  // this project. The Sprints section, Task Sprint field and board filters all key off this.
  const sprintEnabledGroups = project.taskGroups.filter((g) => g.pod?.sprintWorkflowEnabled);
  const hasSprintWorkflow = sprintEnabledGroups.length > 0;
  const canManageSprintsHere = canManageSprints(user, project, sprintEnabledGroups);
  const sprints = hasSprintWorkflow
    ? await prisma.sprint.findMany({
        where: { projectId: project.id },
        include: { _count: { select: { tasks: true } } },
        orderBy: [{ startDate: "asc" }, { createdAt: "asc" }],
      })
    : [];

  // Sprint-wise board (final build): clicking any Sprint (Planned/Active/Completed) scopes the
  // existing Kanban to just that sprint's tasks — a navigation filter, not a new screen. Only a
  // real sprint on this project counts; anything else falls back to the full board.
  const focusSprint = sprintParam ? sprints.find((s) => s.id === sprintParam) ?? null : null;

  // Sprints tab: per-sprint task counts for the progress bars, and which sprint's board is shown
  // underneath — the one picked (?sprint=), else the Active sprint, else the first not-completed one.
  const sprintCounts = await countSprintTasks(sprints.map((sp) => sp.id));
  const sprintsByRelevance = [...sprints].sort(
    (a, b) =>
      ({ ACTIVE: 0, PLANNED: 1, COMPLETED: 2 })[a.status] - ({ ACTIVE: 0, PLANNED: 1, COMPLETED: 2 })[b.status] ||
      a.startDate.getTime() - b.startDate.getTime(),
  );

  const sprintTiming = (st: (typeof sprints)[number]) => {
    const DAY = 24 * 60 * 60 * 1000;
    const daysTo = (d: Date) => Math.ceil((d.getTime() - now.getTime()) / DAY);
    const plural = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
    if (st.status === "COMPLETED") return { label: "Completed", tone: "muted" as const };
    if (st.status === "PLANNED") {
      const n = daysTo(st.startDate);
      return n > 0 ? { label: `Starts in ${plural(n)}`, tone: "muted" as const } : { label: "Ready to start", tone: "warn" as const };
    }
    const left = daysTo(st.endDate);
    if (left < 0) return { label: `Ended ${plural(-left)} ago`, tone: "late" as const };
    if (left <= 2) return { label: left === 0 ? "Ends today" : `${plural(left)} left`, tone: "warn" as const };
    return { label: `${plural(left)} left`, tone: "ok" as const };
  };

  // Project Milestones (PRD — agency-wide): an ordered checklist for every project, managed by
  // the project-management tier and read-only for everyone else who can see the project.
  const canManageMilestonesHere = canManageMilestones(user, project);
  const milestones = await prisma.milestone.findMany({
    where: { projectId: project.id },
    orderBy: { order: "asc" },
  });

  // Every LEAD-role instance not already representing a discipline on this project —
  // one option per (user, cluster, pod) tuple, since attaching picks a specific one. A
  // pod-restricted Cluster Head only sees Leads from their own pod(s) in this dropdown.
  // Co-Leads count as attached too: they already lead a team here, so they're never offered as a separate one.
  // Co-Lead links that reach each team: Leads linked to its named Lead in Users & Roles, from the team's department.
  const linkedCoLeads = new Map(
    project.taskGroups.map((g) => [g.id, g.lead.coLeadLinksAsLead.filter((l) => l.coLead.roles.some((r) => isCoLeadCandidate(r, g)))]),
  );
  const attachedLeadUserIds = new Set(
    project.taskGroups.flatMap((g) => [
      g.leadUserId,
      ...g.coLeads.map((c) => c.userId),
      ...(linkedCoLeads.get(g.id) ?? []).map((l) => l.coLeadUserId),
    ]),
  );
  const availableLeadRoles = allLeadRoles.filter(
    (r) => r.user.isActive && !attachedLeadUserIds.has(r.userId) && canAttachLeadRole(user, project, r),
  );

  const secondsByGroup = new Map<string, number>();
  let projectTotalSeconds = 0;
  for (const log of timeLogs) {
    const seconds = log.durationSeconds ?? secondsSince(log.startTime);
    projectTotalSeconds += seconds;
    if (log.task.groupId) {
      secondsByGroup.set(log.task.groupId, (secondsByGroup.get(log.task.groupId) ?? 0) + seconds);
    }
  }

  const tasksByGroupId = new Map<string, typeof topLevelTasks>();
  const ungroupedTasks: typeof topLevelTasks = [];
  for (const t of topLevelTasks) {
    if (!t.groupId) {
      ungroupedTasks.push(t);
      continue;
    }
    const arr = tasksByGroupId.get(t.groupId) ?? [];
    arr.push(t);
    tasksByGroupId.set(t.groupId, arr);
  }

  // Task Group *existing-task* visibility is strict (Task Grouping & Cross-Group Handoff,
  // rule 2): a Lead sees the full task list only for their own group; oversight roles
  // (Admin/Cluster Head/Account-Client-Services) see every group's tasks. Task *creation*
  // is project-wide for any Lead attached to this project — so every group's card is
  // surfaced to them (to create/hand off into it) even when its existing tasks stay
  // hidden beyond their own.
  const canCreateAnywhere = canCreateTaskInGroup(user, project);
  // Added to this project's team: sees its Sprints and Bugs even when their own pod isn't one of its groups.
  const isTeamMember = !!(await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId: project.id, userId: user.id } },
    select: { id: true },
  }));
  // ...but a Lead or Contributor in a pod sees the project's sprints that way only when their own team works on it
  // (ownTeamWorksOn): a project team place on someone else's project doesn't open every team's sprints.
  const teamSeesSprints = isTeamMember && ownTeamWorksOn(user, project.taskGroups);
  // Which of this project's teams have Task Templates, so an authorized creator sees "+ Add from templates" on that
  // group (and on its sprints' boards). One grouped query, never per group. Only someone who may create tasks for
  // others (canCreateTaskInGroup, the same gate addTasksFromCatalog enforces) gets the button: a Contributor's
  // self-create right covers one task assigned to themselves, not bulk-adding templates.
  const projectPodIds = [...new Set(project.taskGroups.map((g) => g.podId).filter((id): id is string => !!id))];
  const catalogPodIds = new Set(
    !canCreateAnywhere || projectPodIds.length === 0
      ? []
      : (
          await prisma.taskTemplate.findMany({
            where: { active: true, podId: { in: projectPodIds } },
            select: { podId: true },
            distinct: ["podId"],
          })
        ).map((t) => t.podId),
  );
  const groupCards = project.taskGroups
    .map((group) => {
      const tasks = tasksByGroupId.get(group.id) ?? [];
      const isThisGroupsLead = isLeadOfGroup(user, group);
      const isCalendarPipelineOversight = socialMediaOversight && isCalendarPipelinePod(group.pod?.name);
      // A user an Admin has restricted to their own tasks never gets the whole-group view, whatever
      // their role (see canViewTask).
      const canSeeAllTasks =
        !user.restrictToOwnTasks && (canOverseeGroup(user, project, group) || isThisGroupsLead || isCalendarPipelineOversight);
      const isOwnTask = (t: (typeof tasks)[number]) => t.assignedToId === user.id || t.createdById === user.id;
      const hasOwnTask = tasks.some(isOwnTask);
      // A Contributor may self-create in a group that belongs to their own pod (PRD 8.2).
      const canSelfCreateHere = canSelfCreateInGroup(user, group);
      const teamSeesGroup = isTeamMember && !!(group.pod?.sprintWorkflowEnabled || group.pod?.bugTrackingEnabled);
      const visible = canSeeAllTasks || hasOwnTask || canCreateAnywhere || canSelfCreateHere || teamSeesGroup;
      const shownTasks = canSeeAllTasks ? tasks : tasks.filter(isOwnTask);
      return {
        group,
        visible,
        shownTasks,
        hasHiddenTasks: !canSeeAllTasks && tasks.length > shownTasks.length,
        canCreateTask: canCreateAnywhere || canSelfCreateHere,
        canUseCatalog: canCreateAnywhere && !!group.podId && catalogPodIds.has(group.podId),
        canSeeAll: canSeeAllTasks,
        canRemove: canManageThisGroup(user, project, group) && tasks.length === 0,
        // Whoever attaches and removes teams also sets their co-Leads.
        canManageCoLeads: canAttachGroups && canManageThisGroup(user, project, group),
        totalSeconds:
          !user.restrictToOwnTasks && (canViewGroupTimeRollup(user, project, group) || isCalendarPipelineOversight)
            ? secondsByGroup.get(group.id) ?? 0
            : null,
      };
    })
    .filter((c) => c.visible)
    .sort((a, b) => groupRelevance(user, a.group) - groupRelevance(user, b.group));
  // Teams behind "+ Add from templates" on each open sprint's board (the Sprints page offers the same, see getSprintPanel).
  const sprintTemplateGroups = sprintTemplateTeams(
    groupCards.filter((c) => c.canUseCatalog).map((c) => c.group),
    catalogPodIds,
  );

  // A viewer who can't see every task in a Sprint-enabled group (e.g. a Contributor) only sees the
  // sprints that hold a task they can see — not other people's sprints — and counts only those tasks.
  const seesAllSprintTasks = groupCards.some((c) => c.group.pod?.sprintWorkflowEnabled && c.canSeeAll);
  const visibleTopLevelTasks = groupCards.flatMap((c) => c.shownTasks);
  const visibleSprintIds = new Set(
    sprints
      .filter((sp) => seesAllSprintTasks || teamSeesSprints || visibleTopLevelTasks.some((t) => t.sprintId === sp.id))
      .map((sp) => sp.id),
  );
  const visibleSprintsByRelevance = sprintsByRelevance.filter((sp) => visibleSprintIds.has(sp.id));

  // A Lead (or Admin) can change a task's assignee straight from the list: the people on their team, per group.
  const groupAssigneePools = new Map(
    await Promise.all(
      groupCards
        .filter((c) => canAssignAnyoneInGroup(user, c.group))
        .map(async (c) => [c.group.id, await getGroupAssigneePool(c.group, project.clusterId)] as const),
    ),
  );

  // Bugs are managed on their own Bugs tab, so the Tasks tab (list, Kanban, Calendar) shows tasks only.
  const notBug = (t: { taskType: string }) => t.taskType !== "BUG";

  const shownUngroupedTasks = isOversight
    ? ungroupedTasks
    : ungroupedTasks.filter((t) => t.assignedToId === user.id || t.createdById === user.id);

  // Project Completion % (final build) — one card per attached Development/Design Task Group the
  // viewer may see: oversight roles see every qualifying discipline; a Lead sees only their own
  // group. Empty (section hidden) on projects with no Dev/Design group, e.g. SEO/Social retainers.
  const allTasksFlat = topLevelTasks.flatMap((t) => [t, ...(t.subtasks ?? [])]);
  const completionGroups = project.taskGroups
    .filter(
      (g) =>
        isCompletionTrackedPod(g.pod?.name) &&
        (canOverseeGroup(user, project, g) || isLeadOfGroup(user, g)),
    )
    .map((g) => {
      const groupTasks = allTasksFlat.filter((t) => t.groupId === g.id);
      return { id: g.id, name: g.name, ...computeGroupCompletion(groupTasks, user.location, now) };
    });

  // Flat, identically-scoped task set for the Kanban/Calendar renderings — the exact same
  // tasks the list shows (subtasks flattened into their own cards, since those views don't
  // nest). Switching view never widens what's visible (PRD 8.11 §1).
  const flatViewTasks: ViewTask[] = [
    ...groupCards.flatMap((c) => c.shownTasks),
    ...shownUngroupedTasks,
  ]
    .filter(notBug)
    .flatMap((t) => [
    toViewTask(t, project.id, runningTaskIds),
    ...(t.subtasks ?? []).map((s) => toViewTask(s, project.id, runningTaskIds)),
  ]);
  const todayKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(now.getUTCDate()).padStart(2, "0")}`;

  const canEdit = canEditProjectInCluster(user, project);
  const canSeeMaxHours = canViewMaxAllocatedHours(user, project);
  const canSeeProjectTotal = canViewProjectTimeRollup(user, project);

  const updateProjectWithId = updateProject.bind(null, project.id);
  const attachTaskGroupWithId = attachTaskGroup.bind(null, project.id);
  const removeTaskGroupWithId = removeTaskGroup.bind(null, project.id);
  const createSprintWithId = createSprint.bind(null, project.id);
  const createMilestoneWithId = createMilestone.bind(null, project.id);
  const addProjectAttachmentWithId = addProjectAttachment.bind(null, project.id);
  const editProjectAttachmentWithId = editProjectAttachment.bind(null, project.id);
  const deleteProjectAttachmentWithId = deleteProjectAttachment.bind(null, project.id);

  // Existing tasks this person could put into a sprint: top-level, not completed, in a Sprint-enabled
  // group, either in the backlog or in another open sprint, and ones they may move (a Sprint manager
  // sees all they can see; anyone else only their own).
  const sprintById = new Map(sprints.map((sp) => [sp.id, sp]));
  const sprintCandidates = groupCards
    .filter((c) => c.group.pod?.sprintWorkflowEnabled)
    .flatMap((c) => c.shownTasks.filter(notBug).map((t) => ({ t, groupName: c.group.name })))
    .filter(({ t }) => {
      if (t.status === "COMPLETED") return false;
      if (!(canManageSprintsHere || t.assignedToId === user.id || t.createdById === user.id)) return false;
      const current = t.sprintId ? sprintById.get(t.sprintId) : null;
      return !current || current.status !== "COMPLETED";
    })
    .map(({ t, groupName }) => ({
      id: t.id,
      name: t.name,
      groupName,
      assigneeName: t.assignedTo?.name ?? null,
      sprintId: t.sprintId ?? null,
      sprintName: t.sprintId ? sprintById.get(t.sprintId)?.name ?? null : null,
    }))
    .sort((a, b) => Number(!!a.sprintId) - Number(!!b.sprintId) || a.name.localeCompare(b.name));

  // Bugs tab (shown only when a Bug-Tracking team the viewer can see is on this project): the project's
  // bugs grouped into bug sprints — a category (Frontend, Backend, Regression Retesting…) with a due date.
  // Bugs follow the same visibility as the task list (shownTasks), so counts always match the board.
  // Bugs belong to the dev (bug-tracking) team: only people on such a team here, or who oversee it, get the tab
  // (see getBugAccess) — an SEO or content lead attached to the project does not.
  const bugAccess = await getBugAccess(user);
  const bugAccessGroupIds = new Set(bugAccess.groupIds);
  const bugGroupCards = groupCards.filter((c) => c.group.pod?.bugTrackingEnabled && bugAccessGroupIds.has(c.group.id));
  const hasBugTracking = bugGroupCards.length > 0;
  const bugGroupsAll = project.taskGroups.filter((g) => g.pod?.bugTrackingEnabled);
  const canManageBugSprintsHere = canManageBugSprints(user, project, bugGroupsAll);

  // The project's site pages: managers add/edit them here; anyone reporting a bug can pick or add one.
  const canManagePagesHere = canManageProjectPages(user, project);
  const projectPages = await prisma.projectPage.findMany({
    where: { projectId: project.id },
    orderBy: { name: "asc" },
    include: { createdBy: { select: { name: true } }, _count: { select: { tasks: true } } },
  });
  const showPagesTab = canManagePagesHere || projectPages.length > 0;
  const canReportBugHere = bugGroupCards.some((c) => c.canCreateTask);
  const bugSprints = hasBugTracking
    ? await prisma.bugSprint.findMany({ where: { projectId: project.id }, orderBy: [{ dueDate: "asc" }, { name: "asc" }] })
    : [];
  const shownBugs = bugGroupCards.flatMap((c) =>
    c.shownTasks.filter((t) => t.taskType === "BUG").map((t) => ({ t, groupName: c.group.name, group: c.group })),
  );
  const bugSprintById = new Map(bugSprints.map((b) => [b.id, b]));
  const bugsByBugSprint: Record<string, ViewTask[]> = {};
  const bugRowsRaw: Record<string, typeof shownBugs> = {};
  for (const entry of shownBugs) {
    const key = entry.t.bugSprintId && bugSprintById.has(entry.t.bugSprintId) ? entry.t.bugSprintId : "none";
    (bugsByBugSprint[key] ??= []).push(toViewTask(entry.t, project.id, runningTaskIds));
    (bugRowsRaw[key] ??= []).push(entry);
  }
  // Same rule as Sprints: unless the viewer sees every bug on a Bug-Tracking team, only bug sprints that hold
  // a bug they can see are listed.
  const seesAllBugs = isTeamMember || bugGroupCards.some((c) => c.canSeeAll);
  const bugSprintRows: BugSprintRow[] = bugSprints
    .filter((b) => seesAllBugs || (bugRowsRaw[b.id] ?? []).length > 0)
    .map((b) => {
      const counts = bugCountsOf((bugRowsRaw[b.id] ?? []).map((e) => e.t));
      const timing = bugSprintTiming(b.dueDate, counts, now);
      return {
        id: b.id,
        name: b.name,
        dueLabel: formatDate(b.dueDate),
        dueInput: b.dueDate.toISOString().slice(0, 10),
        bugCount: counts.total,
        counts,
        timingLabel: timing.label,
        timingTone: timing.tone,
        dueMs: b.dueDate.getTime(),
        finished: counts.total > 0 && counts.completed === counts.total,
      };
    })
    // Soonest due first; a bug sprint whose bugs are all closed drops to the bottom.
    .sort((a, b) => Number(a.finished) - Number(b.finished) || a.dueMs - b.dueMs)
    .map(({ dueMs: _d, finished: _f, ...row }) => row);
  if ((bugRowsRaw.none ?? []).length > 0) {
    const counts = bugCountsOf((bugRowsRaw.none ?? []).map((e) => e.t));
    bugSprintRows.push({
      id: "none",
      name: "Not in a bug sprint",
      isBucket: true,
      dueLabel: "",
      dueInput: "",
      bugCount: counts.total,
      counts,
      timingLabel: "",
      timingTone: "muted",
    });
  }
  // Existing bugs this person could file under a bug sprint (open ones they manage or own).
  const bugCandidates = shownBugs
    .filter(({ t }) => t.status !== "COMPLETED" && canAssignBugToBugSprint(user, project, bugGroupsAll, t))
    .map(({ t, groupName }) => {
      const current = t.bugSprintId ? bugSprintById.get(t.bugSprintId) : null;
      return {
        id: t.id,
        name: t.name,
        groupName,
        assigneeName: t.assignedTo?.name ?? null,
        sprintId: current?.id ?? null,
        sprintName: current?.name ?? null,
      };
    })
    .sort((a, b) => Number(!!a.sprintId) - Number(!!b.sprintId) || a.name.localeCompare(b.name));

  // Bulk assign (a team Lead triaging a batch): the open bugs on teams this viewer leads, and the people on
  // those teams they can be handed to. Empty for everyone else, so the button never shows.
  const assignableBugEntries = shownBugs.filter(({ t, group }) => t.status !== "COMPLETED" && canAssignAnyoneInGroup(user, group));
  const assignPools = assignableBugEntries.length
    ? await Promise.all(
        bugGroupsAll.filter((g) => canAssignAnyoneInGroup(user, g)).map((g) => getGroupAssigneePool(g, project.clusterId)),
      )
    : [];
  const bugAssigneeOptions = Array.from(new Map(assignPools.flat().map((u) => [u.id, u])).values()).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const assignableBugs = assignableBugEntries.map(({ t, groupName }) => ({
    id: t.id,
    name: t.name,
    groupName,
    assigneeName: t.assignedTo?.name ?? null,
    sprintId: t.bugSprintId && bugSprintById.has(t.bugSprintId) ? t.bugSprintId : null,
    sprintName: null,
    badge: statusLabel(t.status, "BUG"),
  }));

  // Sprints are for the dev team: the tab is shown to people on a Sprint-enabled team of this project, to anyone
  // who oversees it, and to whoever has a sprint task of their own here — not to the project's other disciplines.
  const sprintViewer =
    sprintEnabledGroups.some(
      (g) =>
        groupInScope(user, {
          id: g.id,
          leadUserId: g.leadUserId,
          clusterId: g.clusterId,
          podId: g.podId,
          project: { clusterId: project.clusterId },
        }) || canSelfCreateInGroup(user, g),
    ) ||
    teamSeesSprints ||
    visibleTopLevelTasks.some((t) => t.sprintId !== null);
  const showSprintsTab = hasSprintWorkflow && sprintViewer;

  // Sprints and Bugs get their own tabs, shown only when the project has the matching discipline AND the viewer
  // is part of it.
  const activeTab =
    tabParam === "overview"
      ? "overview"
      : tabParam === "sprints" && showSprintsTab
        ? "sprints"
        : tabParam === "bugs" && hasBugTracking
          ? "bugs"
          : tabParam === "pages" && showPagesTab
            ? "pages"
            : "tasks";
  const taskCount = flatViewTasks.length;
  const deadlinePassed =
    !!project.deadline && project.deadline < now && project.status !== "COMPLETED" && project.status !== "CANCELLED";
  const tabs: { key: string; label: string; href: string; count: number | undefined }[] = [
    { key: "tasks", label: "Tasks", href: `/projects/${project.id}`, count: taskCount },
    ...(showSprintsTab
      ? [{ key: "sprints", label: "Sprints", href: `/projects/${project.id}?tab=sprints`, count: visibleSprintIds.size }]
      : []),
    ...(hasBugTracking
      ? [{ key: "bugs", label: "Bugs", href: `/projects/${project.id}?tab=bugs`, count: shownBugs.length }]
      : []),
    ...(showPagesTab ? [{ key: "pages", label: "Pages", href: `/projects/${project.id}?tab=pages`, count: projectPages.length }] : []),
    { key: "overview", label: "Overview", href: `/projects/${project.id}?tab=overview`, count: undefined },
  ];

  return (
    // Wider than a single reading column — the Task Group tables below have 6 columns
    // (Task/Assignee/Due Date/Priority/Status/Revisions) that were cramped to ~78px for
    // Due Date at max-w-2xl, tight enough for an overdue badge to wrap awkwardly.
    <div>
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm text-gs-gray">
        <Link href="/projects" className="hover:text-gs-black hover:underline">
          Projects
        </Link>
        <span aria-hidden>/</span>
        <span className="truncate font-medium text-gs-black/70">{project.name}</span>
      </nav>

      {/* One card: identity, key facts, then the section tabs along its bottom edge (Zoho-style). */}
      <header className="mt-3 overflow-hidden rounded-xl border border-gs-gray/10 bg-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4 p-5 md:p-6">
          <div className="flex min-w-0 items-start gap-4">
            <span
              aria-hidden
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gs-red/10 font-heading text-xl font-semibold text-gs-red"
            >
              {project.name.charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h1 className="text-2xl font-semibold tracking-tight">{project.name}</h1>
                <ProjectStatusChip status={project.status} />
                {project.archivedAt && (
                  <span className="rounded-full bg-gs-light px-2.5 py-0.5 text-xs font-medium text-gs-gray">Archived</span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="rounded-md bg-gs-black/5 px-2 py-1 font-medium text-gs-black/75">{project.client.name}</span>
                <span className="rounded-md bg-gs-black/5 px-2 py-1 text-gs-gray">{project.cluster.name}</span>
                <span className="rounded-md bg-gs-black/5 px-2 py-1 text-gs-gray">{project.serviceType.name}</span>
                {isAdmin(user) && project.dealLink && (
                  <a
                    href={project.dealLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-md bg-gs-red/10 px-2 py-1 font-medium text-gs-red hover:bg-gs-red/15"
                  >
                    Deal link ↗
                  </a>
                )}
                {isAdmin(user) && project.referenceNumber && (
                  <span className="rounded-md bg-gs-black/5 px-2 py-1 tabular-nums text-gs-gray">Ref {project.referenceNumber}</span>
                )}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <CopyLinkButton path={`/projects/${project.id}`} noun="project" className="btn btn-secondary" />
            {!project.archivedAt && canManageProjectTeam(user, project) && (
              <ProjectTeamDialog variant="button" projectId={project.id} projectName={project.name} />
            )}
            {isAdmin(user) && (
              <Link href={`/projects/${project.id}?tab=overview#edit-project`} className="btn btn-secondary">
                Edit project
              </Link>
            )}
            {canSeeProjectTotal && (
              <Link href={`/projects/${project.id}/report`} className="btn btn-secondary">
                Core Project/Task Report
              </Link>
            )}
            {isAdmin(user) && (
              <DeleteProjectDialog
                variant="button"
                projectName={project.name}
                summary={deleteSummary || undefined}
                action={deleteProject.bind(null, project.id)}
              />
            )}
          </div>
        </div>

        <dl className="grid grid-cols-2 border-t border-gs-gray/10 sm:grid-cols-4 [&>div]:px-5 [&>div]:py-3.5 md:[&>div]:px-6 [&>div:not(:first-child)]:border-gs-gray/10 sm:[&>div:not(:first-child)]:border-l">
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Start date</dt>
            <dd className="mt-1 font-heading text-base font-semibold">{project.startDate ? formatDate(project.startDate) : "—"}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Deadline</dt>
            <dd className={`mt-1 font-heading text-base font-semibold ${deadlinePassed ? "text-gs-red" : ""}`}>
              {project.deadline ? formatDate(project.deadline) : "—"}
              {deadlinePassed && <span className="ml-1.5 text-xs font-medium">Overdue</span>}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Tasks</dt>
            <dd className="mt-1 font-heading text-base font-semibold tabular-nums">{taskCount}</dd>
          </div>
          {canSeeProjectTotal && (
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Time logged</dt>
              <dd className="mt-1 font-heading text-base font-semibold tabular-nums">{formatDuration(projectTotalSeconds)}</dd>
            </div>
          )}
        </dl>

      </header>

      <nav aria-label="Project sections" className="mt-3 flex gap-1 overflow-x-auto overflow-y-hidden rounded-xl border border-gs-gray/10 bg-white px-2 shadow-sm [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map((t) => {
          const active = t.key === activeTab;
          return (
            <Link
              key={t.key}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-12 shrink-0 items-center gap-2 border-b-2 px-4 text-sm font-medium transition-colors ${
                active ? "border-gs-red text-gs-black" : "border-transparent text-gs-gray hover:text-gs-black"
              }`}
            >
              {t.label}
              {t.count !== undefined && (
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
                    active ? "bg-gs-red/10 text-gs-red" : "bg-white text-gs-gray shadow-sm"
                  }`}
                >
                  {t.count}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {activeTab === "tasks" ? (
        <div className="pt-5">
          <TaskDrawerProvider>
          <TaskViews
            surfacePath={`/projects/${project.id}`}
            tasks={flatViewTasks}
            todayKey={todayKey}
            sprintFilterEnabled={showSprintsTab}
            focusSprint={focusSprint ? { id: focusSprint.id, name: focusSprint.name } : undefined}
          >
            <TaskGroupsSection
            projectId={project.id}
            groupCards={groupCards.map((c) => ({
              id: c.group.id,
              name: c.group.name,
              leadName: c.group.lead.name,
              tasks: c.shownTasks.filter(notBug).map((t) => toGroupTaskRow(t, now, runningTaskIds)),
              hasHiddenTasks: c.hasHiddenTasks,
              assignees: groupAssigneePools.get(c.group.id) ?? [],
              canCreateTask: c.canCreateTask,
              canUseCatalog: c.canUseCatalog,
              canRemove: c.canRemove,
              coLeads: [
                ...c.group.coLeads
                  // Someone also linked to the named Lead is listed once, as linked (below).
                  .filter((cl) => !(linkedCoLeads.get(c.group.id) ?? []).some((l) => l.coLeadUserId === cl.userId))
                  .map((cl) => ({
                    id: cl.id,
                    name: cl.user.name,
                    // A co-Lead place only counts while they're active and still a Lead (see auth.ts).
                    inactive: !cl.user.isActive || !cl.user.roles.some((r) => r.role === "LEAD"),
                  })),
                // Co-Lead links: managed in Users & Roles, so shown without a Remove here.
                ...(linkedCoLeads.get(c.group.id) ?? []).map((l) => ({
                  id: `link-${l.id}`,
                  name: l.coLead.name,
                  inactive: !l.coLead.isActive,
                  via: c.group.lead.name,
                })),
              ],
              canManageCoLeads: c.canManageCoLeads,
              coLeadOptions: c.canManageCoLeads
                ? allLeadRoles
                    .filter(
                      (r) =>
                        r.user.isActive &&
                        // Not anyone who already leads a team on this project (see addCoLead).
                        !project.taskGroups.some((g) => g.leadUserId === r.userId) &&
                        !c.group.coLeads.some((cl) => cl.userId === r.userId) &&
                        !(linkedCoLeads.get(c.group.id) ?? []).some((l) => l.coLeadUserId === r.userId) &&
                        isCoLeadCandidate(r, c.group),
                    )
                    .map((r) => ({ id: r.userId, label: r.user.name }))
                : [],
              department: c.group.pod?.name ?? null,
              totalSeconds: c.totalSeconds,
              // Team Capacity (hrs/wk) — Development/QA teams only; editable by Admin/Cluster Head.
              isDevQa: !!c.group.pod?.sprintWorkflowEnabled,
              capacity: c.group.capacityHoursPerWeek?.toString() ?? null,
              canEditCapacity: canSetTeamCapacity(user, project, c.group),
            }))}
            ungroupedTasks={shownUngroupedTasks.filter(notBug).map((t) => toGroupTaskRow(t, now, runningTaskIds))}
            setCapacityAction={setTeamCapacity}
            canAttachGroups={canAttachGroups}
            availableLeadRoles={availableLeadRoles.map((r) => ({
              id: r.id,
              label: [r.user.name, [r.cluster?.name, r.pod?.name].filter(Boolean).join(" · ")].filter(Boolean).join(" · "),
            }))}
            attachAction={attachTaskGroupWithId}
            removeAction={removeTaskGroupWithId}
            addCoLeadAction={addCoLead.bind(null, project.id)}
            removeCoLeadAction={removeCoLead.bind(null, project.id)}
            />
          </TaskViews>
          </TaskDrawerProvider>
        </div>
      ) : activeTab === "sprints" ? (
        <div className="pt-5">
          {/* Each sprint is an expandable panel with its own board. The sprint picked in the URL
              (?sprint=, e.g. from the Sprints menu) starts open; otherwise the Active one does. */}
          <SprintsSection
            surfacePath={`/projects/${project.id}`}
            defaultOpenId={(focusSprint && visibleSprintIds.has(focusSprint.id) ? focusSprint : visibleSprintsByRelevance[0])?.id ?? null}
            canManage={canManageSprintsHere}
            projectId={project.id}
            canCreateTask={groupCards.some((c) => c.group.pod?.sprintWorkflowEnabled && c.canCreateTask)}
            createAction={createSprintWithId}
            updateAction={updateSprint}
            setStatusAction={setSprintStatus}
            addTasksAction={addTasksToSprint}
            templateGroups={sprintTemplateGroups}
            candidates={sprintCandidates}
            tasksBySprint={Object.fromEntries(
              visibleSprintsByRelevance.map((sp) => [sp.id, flatViewTasks.filter((t) => t.sprintId === sp.id)]),
            )}
            sprints={visibleSprintsByRelevance.map((sp) => {
              const timing = sprintTiming(sp);
              const counts = seesAllSprintTasks || teamSeesSprints
                ? sprintCountsFor(sprintCounts, sp.id)
                : bugCountsOf(visibleTopLevelTasks.filter((t) => t.sprintId === sp.id));
              return {
                id: sp.id,
                name: sp.name,
                status: sp.status,
                startLabel: formatDate(sp.startDate),
                endLabel: formatDate(sp.endDate),
                startInput: sp.startDate.toISOString().slice(0, 10),
                endInput: sp.endDate.toISOString().slice(0, 10),
                taskCount: seesAllSprintTasks || teamSeesSprints ? sp._count.tasks : counts.total,
                datesLocked: sp.status !== "PLANNED",
                counts,
                timingLabel: timing.label,
                timingTone: timing.tone,
              };
            })}
          />
        </div>
      ) : activeTab === "pages" ? (
        <div className="pt-5">
          <ProjectPagesSection
            pages={projectPages.map((p) => ({ id: p.id, name: p.name, url: p.url, bugCount: p._count.tasks, addedBy: p.createdBy.name }))}
            canManage={canManagePagesHere}
            addAction={addProjectPages.bind(null, project.id)}
            updateAction={updateProjectPage}
            deleteAction={deleteProjectPage}
          />
        </div>
      ) : activeTab === "bugs" ? (
        <div className="pt-5">
          <BugsSection
            projectId={project.id}
            surfacePath={`/projects/${project.id}`}
            canManage={canManageBugSprintsHere}
            canReport={canReportBugHere}
            defaultOpenId={bugSprintParam ?? null}
            sprints={bugSprintRows}
            bugsBySprint={bugsByBugSprint}
            candidates={bugCandidates}
            assignable={assignableBugs}
            assigneeOptions={bugAssigneeOptions}
            assignAction={assignBugsInBulk.bind(null, project.id)}
            createAction={createBugSprint.bind(null, project.id)}
            updateAction={updateBugSprint}
            deleteAction={deleteBugSprint}
            addBugsAction={addBugsToBugSprint}
          />
        </div>
      ) : (
        <div className="pt-5">
          <CompletionSection groups={completionGroups} />

          {/* Constrained narrower than the page itself — short form fields/labels stretching
              to the full table width below would read as ungrounded, not "denser". */}
          <div id="edit-project" className="mt-6 max-w-2xl scroll-mt-24">
            {canEdit ? (
              <ProjectEditForm
                action={updateProjectWithId}
                serviceTypes={serviceTypes}
                clusters={clusterOptions}
                accountManagers={accountManagers}
                dependencyTrackers={dependencyTrackers}
                defaults={{ ...project, accountManagerName: project.accountManager?.name ?? null, dependencyTrackerName: project.dependencyTracker?.name ?? null }}
                canSeeMaxAllocatedHours={canSeeMaxHours}
                canAssignAccountManager={canAssignAccountManager(user, project)}
                canAssignDependencyTracker={canAssignDependencyTracker(user, project)}
              />
            ) : (
              <div className="flex flex-col gap-2 rounded-lg border border-gs-gray/15 bg-white p-6 text-sm">
                <p><span className="text-gs-gray">Service Type:</span> {project.serviceType.name}</p>
                <p><span className="text-gs-gray">Status:</span> {project.status}</p>
                {project.summary && (
                  <p><span className="text-gs-gray">Summary:</span> {project.summary}</p>
                )}
                <p><span className="text-gs-gray">Account Manager:</span> {project.accountManager?.name ?? "Unassigned"}</p>
                <p><span className="text-gs-gray">Dependency Tracker:</span> {project.dependencyTracker?.name ?? "Unassigned"}</p>
                {canSeeMaxHours && (
                  <p>
                    <span className="text-gs-gray">Max Allocated Hours:</span>{" "}
                    {project.maxAllocatedHours
                      ? `${project.maxAllocatedHours.toString()} ${project.hoursAllocationType === "MONTHLY" ? "hrs/month" : "hrs total"}`
                      : "—"}
                  </p>
                )}
              </div>
            )}
          </div>

          <ProjectAttachmentsSection
            attachments={project.attachments}
            currentUserId={user.id}
            canDelete={isAdmin(user)}
            addAction={addProjectAttachmentWithId}
            editAction={editProjectAttachmentWithId}
            deleteAction={deleteProjectAttachmentWithId}
          />

          <MilestonesSection
            canManage={canManageMilestonesHere}
            createAction={createMilestoneWithId}
            toggleAction={toggleMilestone}
            updateAction={updateMilestone}
            reorderAction={reorderMilestone}
            deleteAction={deleteMilestone}
            milestones={milestones.map((m) => ({
              id: m.id,
              title: m.title,
              dueLabel: formatDate(m.dueDate),
              dueInput: m.dueDate.toISOString().slice(0, 10),
              completed: m.completed,
            }))}
          />

          {isAdmin(user) && (
            <section className="mt-10 max-w-2xl rounded-lg border border-gs-gray/15 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-semibold">Admin actions</h2>
              <div className="mt-3 flex flex-wrap items-start gap-3">
                {project.archivedAt ? (
                  <div className="flex flex-wrap items-center gap-3 rounded-md border border-gs-gray/20 bg-gs-light px-3 py-2 text-sm">
                    <span className="text-gs-gray">This project is archived — hidden from listings and reports.</span>
                    <UnarchiveProjectButton action={unarchiveProject.bind(null, project.id)} />
                  </div>
                ) : (
                  <ArchiveProjectButton projectName={project.name} action={archiveProject.bind(null, project.id)} />
                )}
                <DeleteProjectForm
                  projectName={project.name}
                  summary={deleteSummary}
                  action={deleteProject.bind(null, project.id)}
                />
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
