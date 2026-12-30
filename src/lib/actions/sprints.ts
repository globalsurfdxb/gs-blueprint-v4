"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { canAssignTaskToSprint, canCreateTaskInGroup, canManageSprints } from "@/lib/permissions";
import type { SprintStatus } from "@/generated/prisma/client";
import { runAction } from "@/lib/run-action";
import { recordSprintResults } from "@/lib/kpi/sprint-results";
import { getLocalDateString } from "@/lib/timezone";
import {
  createSprintTasksFromTemplate,
  loadTemplateGroup,
  notifySprintFromTemplate,
  type TemplateGroup,
} from "@/lib/task-template-apply";

// Sprint management (PRD 8.14). All actions gate on canManageSprints — Lead of a Sprint-enabled
// group on the project, its Cluster Head, or Admin. A Sprint is project-scoped; its dates are set
// at creation and locked once it goes Active until it completes.

const SPRINT_STATUSES = ["PLANNED", "ACTIVE", "COMPLETED"] as const;

/** Load a project with the shape canManageSprints needs, plus its Sprint-enabled groups. */
async function loadProjectForSprintAuth(projectId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { taskGroups: { include: { pod: { select: { name: true, sprintWorkflowEnabled: true } } } } },
  });
  if (!project) return null;
  const sprintEnabledGroups = project.taskGroups.filter((g) => g.pod?.sprintWorkflowEnabled);
  return { project, sprintEnabledGroups };
}

/**
 * Move existing tasks into a sprint. Each must belong to the sprint's project and a Sprint-enabled
 * discipline, and the person must be allowed to move THAT task (a Sprint manager, or its
 * assignee/creator — the rule on the task's own Sprint field). Others are skipped and counted.
 */
async function moveTasksIntoSprint(
  user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>,
  sprint: { id: string; projectId: string },
  loaded: NonNullable<Awaited<ReturnType<typeof loadProjectForSprintAuth>>>,
  taskIds: string[],
) {
  if (taskIds.length === 0) return { added: 0, skipped: 0 };
  const tasks = await prisma.task.findMany({
    where: { id: { in: taskIds }, projectId: sprint.projectId, parentTaskId: null },
    include: { group: { include: { pod: { select: { sprintWorkflowEnabled: true } } } } },
  });
  const allowed = tasks.filter(
    (t) =>
      t.status !== "COMPLETED" &&
      !!t.group?.pod?.sprintWorkflowEnabled &&
      canAssignTaskToSprint(user, loaded.project, loaded.sprintEnabledGroups, t),
  );
  if (allowed.length > 0) {
    await prisma.task.updateMany({ where: { id: { in: allowed.map((t) => t.id) } }, data: { sprintId: sprint.id } });
  }
  return { added: allowed.length, skipped: taskIds.length - allowed.length };
}

const skippedNotice = (skipped: number) =>
  skipped > 0
    ? `${skipped} task${skipped === 1 ? " was" : "s were"} skipped (no permission or already completed).`
    : undefined;

const createSchema = z
  .object({
    name: z.string().trim().min(1, "Sprint name is required.").max(120),
    startDate: z.string().min(1, "Start date is required."),
    endDate: z.string().min(1, "End date is required."),
  })
  .refine((d) => new Date(d.endDate) >= new Date(d.startDate), {
    message: "End date must be on or after the start date.",
    path: ["endDate"],
  });

export async function createSprint(projectId: string, formData: FormData) {
  return runAction(async () => {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not authenticated.");

  const loaded = await loadProjectForSprintAuth(projectId);
  if (!loaded) throw new Error("Project not found.");
  if (loaded.sprintEnabledGroups.length === 0) {
    throw new Error("Sprint Workflow is not enabled for any discipline on this project.");
  }
  if (!canManageSprints(user, loaded.project, loaded.sprintEnabledGroups)) {
    throw new Error("You don't have permission to manage Sprints on this project.");
  }

  const parsed = createSchema.safeParse({
    name: formData.get("name"),
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate"),
  });
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");

  // A sprint named after a template (optional, picked from the name's suggestions): its team's group, checked BEFORE
  // anything is written, with the same gate as "+ Add from templates" (may create tasks for others in this project).
  const templateId = String(formData.get("templateId") ?? "");
  // The template's tasks ticked in the form; none sent means all of them.
  const templateItemIds = [...new Set(formData.getAll("templateItemId").map(String).filter(Boolean))];
  let templateGroup: TemplateGroup | null = null;
  if (templateId) {
    templateGroup = await loadTemplateGroup(String(formData.get("templateGroupId") ?? ""));
    if (!templateGroup || templateGroup.projectId !== projectId) throw new Error("That template's team isn't on this project.");
    if (!templateGroup.podId || !templateGroup.pod?.sprintWorkflowEnabled) throw new Error("Sprints aren't switched on for that team.");
    if (!canCreateTaskInGroup(user, templateGroup.project)) {
      throw new Error("You don't have permission to add tasks from templates on this project.");
    }
  }

  // The sprint and its template tasks together: if the tasks can't be added, no half-made sprint is left.
  const { sprint, fromTemplate } = await prisma.$transaction(async (tx) => {
    const sprint = await tx.sprint.create({
      data: {
        projectId,
        name: parsed.data.name,
        startDate: new Date(parsed.data.startDate),
        endDate: new Date(parsed.data.endDate),
        createdById: user.id,
      },
    });
    const fromTemplate = templateGroup
      ? await createSprintTasksFromTemplate(tx, {
          user,
          group: templateGroup,
          sprintId: sprint.id,
          dueDate: sprint.endDate,
          templateId,
          itemIds: templateItemIds,
        })
      : null;
    return { sprint, fromTemplate };
  });
  if (templateGroup && fromTemplate) await notifySprintFromTemplate(user, templateGroup, sprint.name, fromTemplate.created);

  // Optionally put existing tasks straight into the new sprint ("add to new").
  const taskIds = Array.from(new Set(formData.getAll("taskId").map(String).filter(Boolean)));
  const { added, skipped } = await moveTasksIntoSprint(user, sprint, loaded, taskIds);

  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/sprints");
  const notice =
    [fromTemplate && templateGroup ? templateNotice(fromTemplate.created, templateGroup) : "", skippedNotice(skipped)]
      .filter(Boolean)
      .join(" ") || undefined;
  return { ok: true as const, added, sprintId: sprint.id, notice };
  });
}

/** "Added 6 tasks from the template, assigned to <Lead> (SEO Lead)." for a sprint created from a template. */
function templateNotice(created: number, group: TemplateGroup) {
  return `Added ${created} task${created === 1 ? "" : "s"} from the template, assigned to ${group.lead.name}${group.pod ? ` (${group.pod.name} Lead)` : ""}.`;
}

const updateSchema = z
  .object({
    name: z.string().trim().min(1, "Sprint name is required.").max(120),
    startDate: z.string().min(1, "Start date is required."),
    endDate: z.string().min(1, "End date is required."),
  })
  .refine((d) => new Date(d.endDate) >= new Date(d.startDate), {
    message: "End date must be on or after the start date.",
    path: ["endDate"],
  });

/** Edit a Sprint's name and dates. Dates can only change while the Sprint is still Planned —
 * once Active they're locked until it completes (PRD 8.14). */
export async function updateSprint(sprintId: string, formData: FormData) {
  return runAction(async () => {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not authenticated.");

  const sprint = await prisma.sprint.findUnique({ where: { id: sprintId } });
  if (!sprint) throw new Error("Sprint not found.");

  const loaded = await loadProjectForSprintAuth(sprint.projectId);
  if (!loaded || !canManageSprints(user, loaded.project, loaded.sprintEnabledGroups)) {
    throw new Error("You don't have permission to manage Sprints on this project.");
  }

  const parsed = updateSchema.safeParse({
    name: formData.get("name"),
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate"),
  });
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");

  const datesLocked = sprint.status !== "PLANNED";
  await prisma.sprint.update({
    where: { id: sprintId },
    data: {
      name: parsed.data.name,
      ...(datesLocked
        ? {}
        : { startDate: new Date(parsed.data.startDate), endDate: new Date(parsed.data.endDate) }),
    },
  });

  revalidatePath(`/projects/${sprint.projectId}`);
  revalidatePath("/sprints");
  });
}

const statusSchema = z.object({ status: z.enum(SPRINT_STATUSES) });

export async function setSprintStatus(sprintId: string, formData: FormData) {
  return runAction(async () => {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not authenticated.");

  const sprint = await prisma.sprint.findUnique({ where: { id: sprintId } });
  if (!sprint) throw new Error("Sprint not found.");

  const loaded = await loadProjectForSprintAuth(sprint.projectId);
  if (!loaded || !canManageSprints(user, loaded.project, loaded.sprintEnabledGroups)) {
    throw new Error("You don't have permission to manage Sprints on this project.");
  }

  const parsed = statusSchema.safeParse({ status: formData.get("status") });
  if (!parsed.success) throw new Error("Invalid status.");

  await prisma.sprint.update({
    where: { id: sprintId },
    data: { status: parsed.data.status as SprintStatus },
  });
  // For the sprint completion KPI: how the sprint stood, before its unfinished tasks move on. Reopened before its end date,
  // it is measured again.
  if (parsed.data.status === "COMPLETED") await recordSprintResults(new Date(), sprintId);
  else if (sprint.endDate.toISOString().slice(0, 10) >= getLocalDateString(user.location, new Date())) {
    await prisma.sprintResult.deleteMany({ where: { sprintId } });
  }

  revalidatePath(`/projects/${sprint.projectId}`);
  revalidatePath("/sprints");
  });
}

const taskSprintSchema = z.object({ sprintId: z.string() });

/**
 * Assign a task to a Sprint or move it back to Backlog (empty value). The task's group must
 * belong to a Sprint-enabled discipline, and the Sprint (if any) must belong to the same
 * project. Never a workflow gate — this only sets a planning field.
 */
export async function setTaskSprint(taskId: string, formData: FormData) {
  return runAction(async () => {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not authenticated.");

  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: { group: { include: { pod: { select: { sprintWorkflowEnabled: true } } } } },
  });
  if (!task) throw new Error("Task not found.");
  if (!task.group?.pod?.sprintWorkflowEnabled) {
    throw new Error("Sprint Workflow is not enabled for this task's discipline.");
  }

  const loaded = await loadProjectForSprintAuth(task.projectId);
  if (!loaded || !canAssignTaskToSprint(user, loaded.project, loaded.sprintEnabledGroups, task)) {
    throw new Error("Only the task's assignee, its creator or a Sprint manager can change its Sprint.");
  }

  const parsed = taskSprintSchema.safeParse({ sprintId: formData.get("sprintId") ?? "" });
  if (!parsed.success) throw new Error("Invalid input.");

  const newSprintId = parsed.data.sprintId || null;
  if (newSprintId) {
    const sprint = await prisma.sprint.findUnique({ where: { id: newSprintId }, select: { projectId: true } });
    if (!sprint || sprint.projectId !== task.projectId) {
      throw new Error("That Sprint doesn't belong to this project.");
    }
  }

  await prisma.task.update({ where: { id: taskId }, data: { sprintId: newSprintId } });

  revalidatePath(`/projects/${task.projectId}/tasks/${taskId}`);
  revalidatePath(`/projects/${task.projectId}`);
  revalidatePath("/sprints");
  });
}

/**
 * Put several existing tasks into a Sprint in one go (the "Add tasks" picker on a sprint). Each task
 * must belong to this sprint's project and a Sprint-enabled discipline, and the person must be
 * allowed to move THAT task (a Sprint manager, or the task's assignee/creator — same rule as the
 * task's own Sprint field). Tasks they may not move are skipped and reported; a Completed sprint
 * takes no new tasks.
 */
export async function addTasksToSprint(sprintId: string, formData: FormData) {
  return runAction(async () => {
    const user = await getCurrentUser();
    if (!user) throw new Error("Your session has expired. Please sign in again.");

    const sprint = await prisma.sprint.findUnique({ where: { id: sprintId } });
    if (!sprint) throw new Error("This sprint no longer exists.");
    if (sprint.status === "COMPLETED") throw new Error("This sprint is completed — reopen it before adding tasks.");

    const taskIds = Array.from(new Set(formData.getAll("taskId").map(String).filter(Boolean)));
    if (taskIds.length === 0) throw new Error("Tick at least one task to add.");

    const loaded = await loadProjectForSprintAuth(sprint.projectId);
    if (!loaded) throw new Error("This sprint's project no longer exists.");

    const { added, skipped } = await moveTasksIntoSprint(user, sprint, loaded, taskIds);
    if (added === 0) {
      throw new Error("None of the selected tasks can be added — you can only move tasks you manage or own.");
    }

    revalidatePath(`/projects/${sprint.projectId}`);
    revalidatePath("/sprints");
    return { ok: true as const, added, notice: skippedNotice(skipped) };
  });
}
