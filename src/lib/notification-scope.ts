import type { NotificationType, Prisma } from "@/generated/prisma/client";

/** An overdue / due-tomorrow reminder for a task that has since been completed: no longer true, so it is
 * never listed or counted. */
export const RESOLVED_REMINDER: Prisma.NotificationWhereInput = {
  type: { in: ["OVERDUE", "DUE_TOMORROW"] },
  relatedTask: { status: "COMPLETED" },
};

/** Notification types addressed to the recipient personally, even though the task is someone else's: a deliverable
 * they were waiting on has been completed, or someone @mentioned them in a comment. These are never filed as team
 * updates. */
const PERSONAL_TYPES: NotificationType[] = ["DEPENDENCY_COMPLETED", "MENTIONED"];

/** A notification about a task that is assigned to SOMEONE ELSE (a team update, as opposed to my own work).
 * Notifications with no task, or about an unassigned task, count as mine — and so do the PERSONAL_TYPES. */
export const teamUpdate = (userId: string): Prisma.NotificationWhereInput => ({
  relatedTask: { assignedToId: { not: userId } },
  type: { notIn: PERSONAL_TYPES },
});

/** The same rule as teamUpdate, for a notification already loaded with its task's assignee. */
export function isTeamUpdate(
  n: { type: NotificationType; relatedTask: { assignedToId: string | null } | null },
  userId: string,
) {
  return !!n.relatedTask?.assignedToId && n.relatedTask.assignedToId !== userId && !PERSONAL_TYPES.includes(n.type);
}
