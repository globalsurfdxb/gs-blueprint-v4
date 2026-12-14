"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, type CurrentUser } from "@/lib/auth";
import { canAssignTaskToSprint, canCreateTaskInGroup, type ProjectWithGroups } from "@/lib/permissions";
import { notifyUsers } from "@/lib/notifications";
import { runAction } from "@/lib/run-action";
import type { Prisma, TaskTemplateFrequency } from "@/generated/prisma/client";
import { FREQUENCY_LABEL, templateTaskDescription } from "@/lib/task-templates";

// "+ Add from templates" (began as the SEO Task Catalog, v1.30). Each team (pod) keeps its own Task
// Templates (Settings → Task Templates); an authorized creator picks from the group's team templates to
// bulk-create real Tasks into a project's Task Group, optionally straight into a Sprint. Creation
// authority is the SAME gate as any other task creation (canCreateTaskInGroup) — this never widens who
// may create work, it just saves typing.

export type CatalogTemplate = {
  id: string;
  category: string;
  name: string;
  frequency: TaskTemplateFrequency;
  frequencyLabel: string;
  defaultOwnerLabel: string | null;
  /** A task made from it goes straight to the group's Lead. */
  assignToLead: boolean;
  instructions: string | null;
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  /** The group already has an open (not Completed) task from this catalog entry, so it can't be created again yet. */
  alreadyAdded: boolean;
  /** Those open tasks (normally one) and where they sit. When the picker targets a sprint, the ones the viewer may
   * move are moved into it instead of being created again. */
  existing: CatalogExistingTask[];
};

export type CatalogExistingTask = {
  taskId: string;
  sprintId: string | null;
  sprintName: string | null;
  sprintCompleted: boolean;
  /** Same rule as "+ Add existing tasks": top-level, not in a completed sprint, and the viewer manages the project's
   * sprints or is the task's assignee/creator. */
  canMove: boolean;
};

/** Open tasks in this group that were made from a catalog entry. A completed one doesn't count, so recurring work
 * (monthly, quarterly, …) can be added again once the previous round is done. */
async function openTemplateTasksInGroup(groupId: string, db: Prisma.TransactionClient = prisma) {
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

/** Whether this person may move an open template task into a sprint (see CatalogExistingTask.canMove). The caller
 * checks that the group's team has Sprint Workflow on. */
function canMoveIntoSprint(
  user: CurrentUser,
  project: ProjectWithGroups,
  sprintEnabledGroups: { leadUserId: string }[],
  task: OpenTemplateTask,
) {
  if (task.parentTaskId !== null || task.sprint?.status === "COMPLETED") return false;
  return canAssignTaskToSprint(user, project, sprintEnabledGroups, task);
}

export type CatalogOptions = {
  groupId: string;
  groupName: string;
  podName: string;
  leadName: string;
  sprintWorkflowEnabled: boolean;
  templates: CatalogTemplate[];
  sprints: { id: string; name: string; status: string }[];
};

/**
 * Read-side for the catalog picker on a given Task Group: the active templates for that group's
 * discipline (pod), plus the project's open sprints (when the discipline has Sprint Workflow on).
 * Only returned to someone who may actually create tasks in the group.
 */
export async function getCatalogOptions(groupId: string) {
  return runAction(async (): Promise<CatalogOptions> => {
    const user = await getCurrentUser();
    if (!user) throw new Error("Your session has expired. Please sign in again.");

    const group = await prisma.taskGroup.findUnique({
      where: { id: groupId },
      include: {
        lead: { select: { name: true } },
        pod: { select: { name: true, sprintWorkflowEnabled: true } },
        project: {
          include: { taskGroups: { include: { pod: { select: { name: true, sprintWorkflowEnabled: true } } } } },
        },
      },
    });
    if (!group) throw new Error("This Task Group no longer exists.");
    if (!group.podId) throw new Error("This Task Group has no team, so it has no task templates.");
    if (!canCreateTaskInGroup(user, group.project)) {
      throw new Error("You don't have permission to add tasks to this group.");
    }

    const [templates, openTasks] = await Promise.all([
      prisma.taskTemplate.findMany({
        where: { podId: group.podId, active: true },
        orderBy: [{ category: "asc" }, { sortOrder: "asc" }],
      }),
      openTemplateTasksInGroup(group.id),
    ]);

    const sprintWorkflowEnabled = !!group.pod?.sprintWorkflowEnabled;
    const sprintEnabledGroups = group.project.taskGroups.filter((g) => g.pod?.sprintWorkflowEnabled);
    const existingByTemplate = new Map<string, CatalogExistingTask[]>();
    for (const t of openTasks) {
      const list = existingByTemplate.get(t.sourceTemplateId!) ?? [];
      list.push({
        taskId: t.id,
        sprintId: t.sprintId,
        sprintName: t.sprint?.name ?? null,
        sprintCompleted: t.sprint?.status === "COMPLETED",
        canMove: sprintWorkflowEnabled && canMoveIntoSprint(user, group.project, sprintEnabledGroups, t),
      });
      existingByTemplate.set(t.sourceTemplateId!, list);
    }
    const sprints = sprintWorkflowEnabled
      ? await prisma.sprint.findMany({
          where: { projectId: group.projectId, status: { not: "COMPLETED" } },
          orderBy: [{ status: "asc" }, { startDate: "asc" }],
          select: { id: true, name: true, status: true },
        })
      : [];

    return {
      groupId: group.id,
      groupName: group.name,
      podName: group.pod?.name ?? "",
      leadName: group.lead.name,
      sprintWorkflowEnabled,
      templates: templates.map((t) => ({
        id: t.id,
        category: t.category,
        name: t.name,
        frequency: t.frequency,
        frequencyLabel: FREQUENCY_LABEL[t.frequency],
        defaultOwnerLabel: t.defaultOwnerLabel,
        assignToLead: t.assignToLead,
        instructions: t.instructions,
        priority: t.priority,
        alreadyAdded: existingByTemplate.has(t.id),
        existing: existingByTemplate.get(t.id) ?? [],
      })),
      sprints,
    };
  });
}

const addSchema = z.object({
  groupId: z.string().min(1),
  sprintId: z.string().nullish(),
  templateIds: z.array(z.string().min(1)).min(1, "Pick at least one task."),
});

/**
 * Bulk-create tasks from catalog entries into a group (optionally straight into a Sprint). Each
 * created task is an ordinary Task — status New, priority from the template, due on the sprint's end
 * date (or a week out when there's no sprint), assigned to the group's Lead only when the template
 * says so (assignToLead; everything else is left for the Lead to allocate), with the template's
 * instructions as its description. Fully independent of the template afterwards (source_template_id
 * is traceability only). With a sprint chosen, an entry that already has an open task in this group
 * moves that task into the sprint rather than creating a second one.
 */
export async function addTasksFromCatalog(input: {
  groupId: string;
  sprintId: string | null;
  templateIds: string[];
}) {
  return runAction(async () => {
    const user = await getCurrentUser();
    if (!user) throw new Error("Your session has expired. Please sign in again.");

    const parsed = addSchema.safeParse(input);
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");

    const group = await prisma.taskGroup.findUnique({
      where: { id: parsed.data.groupId },
      include: {
        pod: { select: { name: true, sprintWorkflowEnabled: true } },
        project: {
          include: { taskGroups: { include: { pod: { select: { name: true, sprintWorkflowEnabled: true } } } } },
        },
      },
    });
    if (!group) throw new Error("This Task Group no longer exists.");
    if (!group.podId) throw new Error("This Task Group has no team, so it has no task templates.");
    if (!canCreateTaskInGroup(user, group.project)) {
      throw new Error("You don't have permission to add tasks to this group.");
    }

    // Sprint target (optional). Same rule as single task creation: the discipline must have Sprint
    // Workflow on and the sprint must belong to this project. Never a workflow gate — a planning field.
    const sprintId = parsed.data.sprintId || null;
    let sprintEnd: Date | null = null;
    if (sprintId) {
      if (!group.pod?.sprintWorkflowEnabled) throw new Error("Sprints aren't switched on for this team.");
      const sprint = await prisma.sprint.findUnique({
        where: { id: sprintId },
        select: { projectId: true, endDate: true, status: true },
      });
      if (!sprint || sprint.projectId !== group.projectId) throw new Error("That Sprint doesn't belong to this project.");
      if (sprint.status === "COMPLETED") throw new Error("This sprint is completed — reopen it before adding tasks.");
      sprintEnd = sprint.endDate;
    }

    // Only templates from THIS group's team, and only active (not hidden) ones.
    const requested = await prisma.taskTemplate.findMany({
      where: { id: { in: parsed.data.templateIds }, podId: group.podId, active: true },
    });
    if (requested.length === 0) throw new Error("None of the selected templates are available any more. Reload and try again.");

    // Due date: the sprint's end, or a week out when there's no sprint. The Lead can adjust per task.
    const dueDate =
      sprintEnd ??
      (() => {
        const t = new Date();
        return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 7));
      })();

    // Never duplicate work already open in this group. The picker marks those entries, but it can be stale (someone
    // else may have added them since it opened), so the check is repeated here — under a lock on the group's row, so
    // two catalog adds to the same group run one after the other and the second sees what the first created.
    // With a sprint chosen, an entry that is already open here is MOVED into the sprint instead (same rule as
    // "+ Add existing tasks"); without one it is skipped.
    const sprintEnabledGroups = group.project.taskGroups.filter((g) => g.pod?.sprintWorkflowEnabled);
    const { created, moved, skipped } = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "task_groups" WHERE "id" = ${group.id} FOR UPDATE`;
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
      return {
        created: toCreate.length,
        moved: toMove.length,
        skipped: requested.length - toCreate.length - movedTemplates,
      };
    });

    // One summary notification to the group's Lead for newly created work (unless they're the one who added it).
    // Moving an existing task into a sprint doesn't notify — same as "+ Add existing tasks".
    if (created > 0 && group.leadUserId !== user.id) {
      await notifyUsers([group.leadUserId], {
        type: "TASK_ASSIGNED",
        message: `${user.name} added ${created} ${group.pod?.name ?? ""} task${created === 1 ? "" : "s"} from templates to your group${sprintId ? " (in a sprint)" : ""}.`,
        relatedProjectId: group.projectId,
      });
    }

    revalidatePath(`/projects/${group.projectId}`);
    if (sprintId) revalidatePath("/sprints");
    return { ok: true as const, created, moved, skipped };
  });
}
