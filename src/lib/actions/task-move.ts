"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { canMoveTaskBetweenProjects } from "@/lib/permissions";
import { runAction } from "@/lib/run-action";

/**
 * Move a whole task (and any subtasks) from its current project to another project — a Cluster Head
 * reorg tool (Admin anywhere). Project-scoped links that don't exist in the destination are cleared:
 * Task Group, Sprint, bug sprint, page and monthly brief. Everything task-scoped — assignee, status,
 * time logs, comments, attachments, bug images, status history — stays with the task.
 *
 * Deliberately blocked, to avoid leaving the data in a half-moved state:
 *  - a subtask (move its parent instead — subtasks follow it);
 *  - a task in a handoff chain (moving one link would split the chain across projects);
 *  - a Content Calendar task (its Publish Date / Content Type tie it to its project's calendar).
 */
export async function moveTaskToProject(taskId: string, formData: FormData) {
  return runAction(async () => {
    const user = await getCurrentUser();
    if (!user) throw new Error("Your session has expired. Please sign in again.");

    const destProjectId = String(formData.get("destProjectId") ?? "");
    const destGroupId = String(formData.get("destGroupId") ?? "") || null;
    if (!destProjectId) throw new Error("Choose a destination project.");

    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        projectId: true,
        parentTaskId: true,
        predecessorTaskId: true,
        publishDate: true,
        contentTypeId: true,
        subtasks: { select: { id: true } },
        successorTask: { select: { id: true } },
      },
    });
    if (!task) throw new Error("This task no longer exists.");
    if (destProjectId === task.projectId) throw new Error("That's the project the task is already in.");

    if (task.parentTaskId) {
      throw new Error("This is a subtask — move its parent task instead, and it moves with it.");
    }
    if (task.predecessorTaskId || task.successorTask) {
      throw new Error("This task is part of a handoff chain — moving it would split the chain. Undo the handoff first.");
    }
    if (task.publishDate && task.contentTypeId) {
      throw new Error("Content Calendar tasks are tied to their project and can't be moved.");
    }

    const [source, destination] = await Promise.all([
      prisma.project.findUnique({
        where: { id: task.projectId },
        include: { taskGroups: { select: { id: true, leadUserId: true, podId: true } } },
      }),
      prisma.project.findUnique({
        where: { id: destProjectId },
        include: { taskGroups: { select: { id: true, leadUserId: true, podId: true } } },
      }),
    ]);
    if (!source) throw new Error("This task's project no longer exists.");
    if (!destination) throw new Error("That destination project no longer exists.");

    if (!canMoveTaskBetweenProjects(user, source, destination)) {
      throw new Error("You can only move tasks between projects within your own cluster.");
    }

    // An optional destination group must actually belong to the destination project.
    if (destGroupId && !destination.taskGroups.some((g) => g.id === destGroupId)) {
      throw new Error("That Task Group isn't part of the destination project.");
    }

    // Clear project-scoped links (they don't exist in the destination); keep everything task-scoped.
    const moveData = {
      projectId: destProjectId,
      groupId: destGroupId,
      sprintId: null,
      bugSprintId: null,
      pageId: null,
      monthlyBriefId: null,
    };

    // The task plus any subtasks move together into the same project (and group, if chosen).
    const ids = [task.id, ...task.subtasks.map((s) => s.id)];
    await prisma.task.updateMany({ where: { id: { in: ids } }, data: moveData });

    revalidatePath(`/projects/${task.projectId}`);
    revalidatePath(`/projects/${destProjectId}`);
    revalidatePath(`/projects/${destProjectId}/tasks/${taskId}`);
    redirect(`/projects/${destProjectId}/tasks/${taskId}`);
  });
}
