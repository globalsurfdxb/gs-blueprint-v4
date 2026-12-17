"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, type CurrentUser } from "@/lib/auth";
import { canViewTask, isAdmin } from "@/lib/permissions";
import { notifyUsers } from "@/lib/notifications";
import { runAction } from "@/lib/run-action";
import { mentionCandidates, resolveMentions } from "@/lib/comment-mentions";
import { mentionedIds } from "@/lib/mention-format";

const commentSchema = z.object({ text: z.string().min(1, "Comment can't be empty.") });

/** The task and its project, loaded for the comment checks. The groups' pod name is needed so canViewTask can
 * evaluate the Social Media cross-group grant (PRD 8.2.2) for calendar-originated Content/Design tasks — Sneha and
 * her Contributors read + comment on that copy. Without it the calendar-pipeline branch can't fire. */
async function loadTaskForComments(user: CurrentUser, projectId: string, taskId: string) {
  const [project, task] = await Promise.all([
    prisma.project.findUnique({
      where: { id: projectId },
      include: { taskGroups: { select: { id: true, leadUserId: true, podId: true, pod: { select: { name: true } } } } },
    }),
    prisma.task.findUnique({ where: { id: taskId } }),
  ]);
  if (!project || !task || task.projectId !== project.id) throw new Error("Task not found.");
  if (!(await canViewTask(user, project, task))) throw new Error("You don't have access to this task.");
  return { project, task };
}

/** "Faisal mentioned you in a comment on "Blog writing"." — one per newly mentioned person, never the author. */
async function notifyMentioned(user: CurrentUser, task: { id: string; name: string; projectId: string }, ids: string[]) {
  await notifyUsers(
    ids.filter((id) => id !== user.id),
    {
      type: "MENTIONED",
      message: `${user.name} mentioned you in a comment on "${task.name}".`,
      relatedTaskId: task.id,
      relatedProjectId: task.projectId,
    },
  );
}

/** The people who can be @mentioned on this task (everyone involved in the project, except you), for the comment box. */
export async function getMentionCandidates(projectId: string, taskId: string) {
  return runAction(async () => {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not signed in.");
    const { project, task } = await loadTaskForComments(user, projectId, taskId);
    return mentionCandidates(project, task, user.id);
  });
}

export async function addComment(projectId: string, taskId: string, formData: FormData) {
  return runAction(async () => {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in.");

  const { project, task } = await loadTaskForComments(user, projectId, taskId);

  const parsed = commentSchema.safeParse({ text: formData.get("text") });
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");

  // Every @mention is checked: only people who can be tagged on this task (comment-mentions.ts) stay tagged.
  const { text, mentionedIds: mentioned } = await resolveMentions(parsed.data.text, project, task, user.id);

  const comment = await prisma.comment.create({
    data: { taskId, authorId: user.id, text },
  });

  // Tagged people get "mentioned you"; the assignee and creator get the usual "new comment" unless they were tagged
  // (one notification each, not two).
  await notifyMentioned(user, task, mentioned);
  await notifyUsers(
    [task.assignedToId, task.createdById].filter((id) => id !== user.id && !mentioned.includes(id ?? "")),
    {
      type: "COMMENT_ADDED",
      message: `New comment on "${task.name}".`,
      relatedTaskId: task.id,
      relatedProjectId: project.id,
    },
  );

  revalidatePath(`/projects/${projectId}/tasks/${taskId}`);
  return comment;
  });
}

export async function editComment(projectId: string, taskId: string, commentId: string, formData: FormData) {
  return runAction(async () => {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in.");

  const comment = await prisma.comment.findUnique({ where: { id: commentId } });
  if (!comment || comment.taskId !== taskId) throw new Error("Comment not found.");
  if (comment.authorId !== user.id) throw new Error("Only the author can edit this comment.");

  const { project, task } = await loadTaskForComments(user, projectId, taskId);

  const parsed = commentSchema.safeParse({ text: formData.get("text") });
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");

  const { text, mentionedIds: mentioned } = await resolveMentions(parsed.data.text, project, task, user.id);

  await prisma.comment.update({
    where: { id: commentId },
    data: { text, isEdited: true, editedAt: new Date() },
  });

  // Only people newly tagged by this edit are told; those already tagged were notified when it was first posted.
  const before = new Set(mentionedIds(comment.text));
  await notifyMentioned(user, task, mentioned.filter((id) => !before.has(id)));

  revalidatePath(`/projects/${projectId}/tasks/${taskId}`);
  });
}

export async function deleteComment(projectId: string, taskId: string, commentId: string, _formData: FormData) {
  return runAction(async () => {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in.");
  if (!isAdmin(user)) throw new Error("Only an Admin can delete comments.");

  await prisma.comment.delete({ where: { id: commentId } });
  revalidatePath(`/projects/${projectId}/tasks/${taskId}`);
  });
}
