import "server-only";
import { prisma } from "@/lib/prisma";
import type { CurrentUser } from "@/lib/auth";
import { canAssignTaskToSprint, canCreateTaskInGroup, type ProjectWithGroups } from "@/lib/permissions";
import { notifyUsers } from "@/lib/notifications";
import type { Prisma } from "@/generated/prisma/client";
import { sprintTemplateTeams, templateTaskDescription, type SprintTemplateTeam } from "@/lib/task-templates";

// The shared core of "+ Add from templates". Used by the templates picker (addTasksFromCatalog) and by creating a
// sprint with templates picked in the same form (createSprint), so both follow exactly the same rules. Not a server
// action module: nothing here is callable from the browser; the actions check the session and call in.

/** A Task Group with what the template rules need: its team, Lead, and its project's groups. */
const TEMPLATE_GROUP_INCLUDE = {
  lead: { select: { name: true } },
  pod: { select: { name: true, sprintWorkflowEnabled: true } },
  project: { include: { taskGroups: { include: { pod: { select: { name: true, sprintWorkflowEnabled: true } } } } } },
} satisfies Prisma.TaskGroupInclude;
export type TemplateGroup = Prisma.TaskGroupGetPayload<{ include: typeof TEMPLATE_GROUP_INCLUDE }>;

export function loadTemplateGroup(groupId: string) {
  return prisma.taskGroup.findUnique({ where: { id: groupId }, include: TEMPLATE_GROUP_INCLUDE });
}

/** Open tasks in this group that were made from a template. A completed one doesn't count, so recurring work
 * (monthly, quarterly, …) can be added again once the previous round is done. */
export async function openTemplateTasksInGroup(groupId: string, db: Prisma.TransactionClient = prisma) {
  return db.task.findMany({
    where: { groupId, sourceTemplateId: { not: null }, status: { not: "COMPLETED" } },
    select: {
      id: true,
      sourceTemplateId: true,
      parentTaskId: true,
      assignedToId: true,
      createdById: true,
      sprintId: true,
      sprint: { select: { name: true, status: true } },
    },
    orderBy: { createdAt: "asc" },
  });
}
type OpenTemplateTask = Awaited<ReturnType<typeof openTemplateTasksInGroup>>[number];

/** Whether this person may move an open template task into a sprint: same rule as "+ Add existing tasks" —
 * top-level, not in a completed sprint, and a sprint manager or the task's assignee/creator. The caller checks that
 * the group's team has Sprint Workflow on. */
export function canMoveIntoSprint(
  user: CurrentUser,
  project: ProjectWithGroups,
  sprintEnabledGroups: { leadUserId: string }[],
  task: OpenTemplateTask,
) {
  if (task.parentTaskId !== null || task.sprint?.status === "COMPLETED") return false;
  return canAssignTaskToSprint(user, project, sprintEnabledGroups, task);
}

/**
 * Create tasks from the chosen templates in a group, optionally straight into a sprint, inside the caller's
 * transaction. Each created task is an ordinary Task: status New, the template's priority, due on `dueDate`,
 * assigned to the group's Lead only when the template says so, with the template's instructions as its description.
 * Never duplicates work already open in the group: with a sprint, a template that is already an open task here moves
 * that task into the sprint instead (if the person may move it); without one it is skipped. The caller has checked
 * the person may create tasks in the group, and that the sprint (if any) is open and on the group's project.
 */
export async function applyTemplates(
  tx: Prisma.TransactionClient,
  input: { user: CurrentUser; group: TemplateGroup; sprintId: string | null; dueDate: Date; templateIds: string[] },
): Promise<{ created: number; moved: number; skipped: number }> {
  const { user, group, sprintId, dueDate } = input;
  if (!group.podId) throw new Error("This Task Group has no team, so it has no task templates.");

  // Only templates from THIS group's team, and only active (not hidden) ones.
  const requested = await tx.taskTemplate.findMany({
    where: { id: { in: input.templateIds }, podId: group.podId, active: true },
  });
  if (requested.length === 0) throw new Error("None of the selected templates are available any more. Reload and try again.");

  // The picker marks templates that are already open, but it can be stale, so the check is repeated here under a
  // lock on the group's row: two adds to the same group run one after the other and the second sees the first's.
  await tx.$queryRaw`SELECT "id" FROM "task_groups" WHERE "id" = ${group.id} FOR UPDATE`;
  const sprintEnabledGroups = group.project.taskGroups.filter((g) => g.pod?.sprintWorkflowEnabled);
  const openTasks = await openTemplateTasksInGroup(group.id, tx);
  const openTemplateIds = new Set(openTasks.map((t) => t.sourceTemplateId!));
  const requestedIds = new Set(requested.map((t) => t.id));
  const toCreate = requested.filter((t) => !openTemplateIds.has(t.id));
  const toMove = sprintId
    ? openTasks.filter(
        (t) =>
          requestedIds.has(t.sourceTemplateId!) &&
          t.sprintId !== sprintId &&
          canMoveIntoSprint(user, group.project, sprintEnabledGroups, t),
      )
    : [];
  if (toCreate.length === 0 && toMove.length === 0) {
    throw new Error(
      sprintId
        ? requested.length === 1
          ? "That task is already in this sprint, or you can't move it."
          : "The selected tasks are already in this sprint, or you can't move them."
        : requested.length === 1
          ? "That task is already open in this group."
          : "All of the selected tasks are already open in this group.",
    );
  }
  if (toMove.length > 0) {
    await tx.task.updateMany({
      where: { id: { in: toMove.map((t) => t.id) }, status: { not: "COMPLETED" } },
      data: { sprintId },
    });
  }
  if (toCreate.length > 0) {
    await tx.task.createMany({
      data: toCreate.map((t) => ({
        projectId: group.projectId,
        groupId: group.id,
        name: t.name,
        description: templateTaskDescription(t),
        priority: t.priority,
        dueDate,
        assignedToId: t.assignToLead ? group.leadUserId : null,
        sprintId,
        sourceTemplateId: t.id,
        createdById: user.id,
      })),
    });
  }
  const movedTemplates = new Set(toMove.map((t) => t.sourceTemplateId!)).size;
  return { created: toCreate.length, moved: toMove.length, skipped: requested.length - toCreate.length - movedTemplates };
}

/** One summary notification to the group's Lead for newly created work (unless they added it themselves). Moving an
 * existing task into a sprint doesn't notify — same as "+ Add existing tasks". */
export async function notifyTemplateTasksAdded(user: CurrentUser, group: TemplateGroup, created: number, inSprint: boolean) {
  if (created === 0 || group.leadUserId === user.id) return;
  await notifyUsers([group.leadUserId], {
    type: "TASK_ASSIGNED",
    message: `${user.name} added ${created} ${group.pod?.name ?? ""} task${created === 1 ? "" : "s"} from templates to your group${inSprint ? " (in a sprint)" : ""}.`,
    relatedProjectId: group.projectId,
  });
}

type ProjectWithTeams = Prisma.ProjectGetPayload<{
  include: { taskGroups: { include: { pod: { select: { name: true; sprintWorkflowEnabled: true } } } } };
}>;

/** The teams whose templates this person may add into a sprint on this project: Sprint-enabled groups whose team has
 * active templates, for someone who may create tasks for others (canCreateTaskInGroup — a Contributor's self-create
 * right doesn't cover bulk-adding). Same list as the board's sprint button (see sprintTemplateTeams). */
export async function templateTeamsForProject(user: CurrentUser, project: ProjectWithTeams): Promise<SprintTemplateTeam[]> {
  if (!canCreateTaskInGroup(user, project)) return [];
  const sprintGroups = project.taskGroups.filter((g) => g.pod?.sprintWorkflowEnabled);
  const podIds = [...new Set(sprintGroups.map((g) => g.podId).filter((id): id is string => !!id))];
  if (podIds.length === 0) return [];
  const catalogPodIds = new Set(
    (
      await prisma.taskTemplate.findMany({
        where: { active: true, podId: { in: podIds } },
        select: { podId: true },
        distinct: ["podId"],
      })
    ).map((t) => t.podId),
  );
  return sprintTemplateTeams(sprintGroups, catalogPodIds);
}
