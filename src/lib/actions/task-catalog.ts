"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { canCreateTaskInGroup } from "@/lib/permissions";
import { runAction } from "@/lib/run-action";
import type { TaskTemplateFrequency } from "@/generated/prisma/client";
import { FREQUENCY_LABEL, type SprintTemplateTeam } from "@/lib/task-templates";
import {
  applyTemplates,
  canMoveIntoSprint,
  loadTemplateGroup,
  notifyTemplateTasksAdded,
  openTemplateTasksInGroup,
  templateTeamsForProject,
} from "@/lib/task-template-apply";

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

    const group = await loadTemplateGroup(groupId);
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

    const group = await loadTemplateGroup(parsed.data.groupId);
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

    // Due date: the sprint's end, or a week out when there's no sprint. The Lead can adjust per task.
    const dueDate =
      sprintEnd ??
      (() => {
        const t = new Date();
        return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 7));
      })();

    const { created, moved, skipped } = await prisma.$transaction((tx) =>
      applyTemplates(tx, { user, group, sprintId, dueDate, templateIds: parsed.data.templateIds }),
    );
    await notifyTemplateTasksAdded(user, group, created, !!sprintId);

    revalidatePath(`/projects/${group.projectId}`);
    if (sprintId) revalidatePath("/sprints");
    return { ok: true as const, created, moved, skipped };
  });
}

/** The teams whose templates can go straight into a new sprint on this project — for the "New sprint" form on the
 * Sprints page, which loads them when a project is chosen. Empty for anyone who may not bulk-add templates. */
export async function getSprintTemplateTeams(projectId: string) {
  return runAction(async (): Promise<SprintTemplateTeam[]> => {
    const user = await getCurrentUser();
    if (!user) throw new Error("Your session has expired. Please sign in again.");
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: { taskGroups: { include: { pod: { select: { name: true, sprintWorkflowEnabled: true } } } } },
    });
    if (!project || project.archivedAt) throw new Error("This project is not available.");
    return templateTeamsForProject(user, project);
  });
}
