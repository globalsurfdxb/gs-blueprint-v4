import "server-only";
import { prisma } from "@/lib/prisma";
import type { CurrentUser } from "@/lib/auth";
import { canAssignTaskToSprint, canCreateTaskInGroup, type ProjectWithGroups, type TaskGroupRef } from "@/lib/permissions";
import { notifyUsers } from "@/lib/notifications";
import type { Prisma } from "@/generated/prisma/client";
import { sprintTemplateTeams, templateTaskDescription, type SprintTemplateTeam } from "@/lib/task-templates";

// The shared core of task templates in use: "+ Add from templates" (addTasksFromCatalog → applyTemplates) and a new
// sprint named after a template (createSprint → createSprintTasksFromTemplate). Not a server action module: nothing
// here is callable from the browser; the actions check the session and call in.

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
      projectId: true,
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
  sprintEnabledGroups: TaskGroupRef[],
  task: OpenTemplateTask,
) {
  if (task.parentTaskId !== null || task.sprint?.status === "COMPLETED") return false;
  return canAssignTaskToSprint(user, project, sprintEnabledGroups, task);
}

/**
 * Add the chosen templates to a group, optionally straight into a sprint, inside the caller's transaction. Each
 * template becomes one ordinary Task named after it (status New, due on `dueDate`, in the sprint if one is chosen)
 * with the template's items as its sub-tasks (same due date). The task and every sub-task are assigned to the
 * group's Lead, who hands the work out from there. Never duplicates work already open in the group: with a sprint, a
 * template that is already an open task here moves that task (with its sub-tasks) into the sprint instead, if the
 * person may move it; without one it is skipped. The caller has checked the person may create tasks in the group,
 * and that the sprint (if any) is open and on the group's project.
 */
export async function applyTemplates(
  tx: Prisma.TransactionClient,
  input: { user: CurrentUser; group: TemplateGroup; sprintId: string | null; dueDate: Date; templateIds: string[] },
): Promise<{ created: number; subtasks: number; moved: number; skipped: number }> {
  const { user, group, sprintId, dueDate } = input;
  if (!group.podId) throw new Error("This Task Group has no team, so it has no sprint templates.");

  // Only templates from THIS group's team, and only active (not hidden) ones.
  const requested = await tx.taskTemplate.findMany({
    where: { id: { in: input.templateIds }, podId: group.podId, active: true },
    include: { items: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { name: true } } },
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
          ? "That template is already in this sprint, or you can't move it."
          : "The selected templates are already in this sprint, or you can't move them."
        : requested.length === 1
          ? "That template is already an open task in this group."
          : "All of the selected templates are already open tasks in this group.",
    );
  }
  if (toMove.length > 0) {
    await tx.task.updateMany({
      where: { id: { in: toMove.map((t) => t.id) }, status: { not: "COMPLETED" } },
      data: { sprintId },
    });
  }
  // One create per template: the main task and its sub-tasks together. Sub-tasks carry no sprint of their own —
  // a sprint holds top-level tasks, as with sub-tasks added by hand. Sub-tasks are listed by creation time, so each
  // gets its own (a millisecond apart, in the template's order) rather than one shared timestamp in random order.
  let clock = Date.now();
  for (const t of toCreate) {
    const shared = {
      projectId: group.projectId,
      groupId: group.id,
      dueDate,
      assignedToId: group.leadUserId,
      createdById: user.id,
    };
    await tx.task.create({
      data: {
        ...shared,
        name: t.name,
        description: templateTaskDescription(t),
        sprintId,
        sourceTemplateId: t.id,
        createdAt: new Date(clock++),
        subtasks:
          t.items.length > 0
            ? {
                createMany: {
                  data: t.items.map((item) => ({ ...shared, name: item.name, createdAt: new Date(clock++) })),
                },
              }
            : undefined,
      },
    });
  }
  const movedTemplates = new Set(toMove.map((t) => t.sourceTemplateId!)).size;
  return {
    created: toCreate.length,
    subtasks: toCreate.reduce((n, t) => n + t.items.length, 0),
    moved: toMove.length,
    skipped: requested.length - toCreate.length - movedTemplates,
  };
}

/** One summary notification to the group's Lead for newly created work, all of it assigned to them (unless they added
 * it themselves). Moving an existing task into a sprint doesn't notify — same as "+ Add existing tasks". */
export async function notifyTemplateTasksAdded(user: CurrentUser, group: TemplateGroup, created: number, inSprint: boolean) {
  if (created === 0 || group.leadUserId === user.id) return;
  await notifyUsers([group.leadUserId], {
    type: "TASK_ASSIGNED",
    message: `${user.name} added ${created} ${group.pod?.name ?? ""} task${created === 1 ? "" : "s"} from templates, with sub-tasks, and assigned ${created === 1 ? "it" : "them"} to you${inSprint ? " (in a sprint)" : ""}.`,
    relatedProjectId: group.projectId,
  });
}

/**
 * A sprint named after a template (the "New sprint" form): each of the template's sub-tasks ticked in the form
 * (`itemIds`; empty means all) becomes its own top-level task in the sprint, in the template's order, due on the
 * sprint's end date and assigned to the group's Lead. Runs in
 * the caller's transaction, right after the sprint is created. Unlike applyTemplates this never skips or moves open
 * work: a sprint is a fresh round, so the same template can start a new sprint every cycle. The caller has checked the
 * person may create tasks in the group and that its team has Sprint Workflow on.
 */
export async function createSprintTasksFromTemplate(
  tx: Prisma.TransactionClient,
  input: { user: CurrentUser; group: TemplateGroup; sprintId: string; dueDate: Date; templateId: string; itemIds?: string[] },
): Promise<{ templateName: string; created: number }> {
  const { user, group, sprintId, dueDate } = input;
  if (!group.podId) throw new Error("This Task Group has no team, so it has no sprint templates.");
  const template = await tx.taskTemplate.findFirst({
    where: { id: input.templateId, podId: group.podId, active: true },
    select: { id: true, name: true, items: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { id: true, name: true } } },
  });
  if (!template) throw new Error("That template isn't available any more. Reload and try again.");

  // Only the ticked sub-tasks; ids not in this template are ignored. Editing a template replaces its sub-tasks (new
  // ids), so a form loaded before an edit matches none of them and is asked to reload rather than guessing.
  let items = template.items;
  if (items.length > 0 && input.itemIds && input.itemIds.length > 0) {
    const wanted = new Set(input.itemIds);
    items = items.filter((i) => wanted.has(i.id));
    if (items.length === 0) throw new Error("That template has changed since the form was opened. Reload and try again.");
  }
  // A template saved before sub-tasks were required may have none: it then gives one task, named after itself.
  const names = items.length > 0 ? items.map((i) => i.name) : [template.name];
  // Tasks are listed by creation time, so each gets its own (a millisecond apart, in the template's order).
  let clock = Date.now();
  await tx.task.createMany({
    data: names.map((name) => ({
      projectId: group.projectId,
      groupId: group.id,
      sprintId,
      name,
      description: templateTaskDescription(template),
      dueDate,
      assignedToId: group.leadUserId,
      createdById: user.id,
      sourceTemplateId: template.id,
      createdAt: new Date(clock++),
    })),
  });
  return { templateName: template.name, created: names.length };
}

/** One notification to the group's Lead for a sprint created from a template (unless they created it themselves). */
export async function notifySprintFromTemplate(user: CurrentUser, group: TemplateGroup, sprintName: string, created: number) {
  if (created === 0 || group.leadUserId === user.id) return;
  await notifyUsers([group.leadUserId], {
    type: "TASK_ASSIGNED",
    message: `${user.name} created the sprint "${sprintName}" from a template and assigned its ${created} ${group.pod?.name ?? ""} task${created === 1 ? "" : "s"} to you.`,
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
