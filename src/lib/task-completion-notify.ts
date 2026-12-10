import "server-only";
import { prisma } from "@/lib/prisma";
import { notifyUsers } from "@/lib/notifications";
import { isCalendarPipelinePod } from "@/lib/permissions";
import { homeDisciplinePod, isCrossDepartmentTask } from "@/lib/dependency-tracker";

type CompletedTask = {
  id: string;
  name: string;
  projectId: string;
  createdById: string;
  assignedToId: string | null;
  predecessorTaskId: string | null;
  parentTaskId: string | null;
  taskType: string;
};

/**
 * Who hears that a task was marked Completed, and how (Task Completion Notifications).
 *
 * Every task: the group's Lead and the task's creator get the usual "marked Completed" notice — never the person who
 * completed it (a Lead approving their own team's work doesn't need telling).
 *
 * A Content or Design task (top-level, not a bug) is a deliverable other people are waiting on, so its completion
 * also goes, as DEPENDENCY_COMPLETED, to:
 *  - the Lead of the team that handed the work over (its predecessor in a handoff chain);
 *  - the project's own team Lead(s) — the discipline its Service Type names (an SEO project's SEO Lead, a Social Media
 *    project's Social Media Lead) — when that's a different team;
 *  - whoever requested it from outside the team (its creator, unless that's the team's Lead or the assignee);
 *  - the project's Dependency Tracker, when the task is one their tracker shows (cross-department, project not
 *    archived) — their link opens the read-only tracker view.
 * Each person gets one notice: the dependency one wins over the plain one.
 */
export async function notifyTaskCompleted(input: {
  task: CompletedTask;
  group: { leadUserId: string; pod: { name: string } | null } | null;
  actor: { id: string; name: string };
}) {
  const { task, group, actor } = input;
  const podName = group?.pod?.name ?? null;
  const isDeliverable =
    task.parentTaskId === null && task.taskType !== "BUG" && group !== null && isCalendarPipelinePod(podName);

  const waiting: (string | null)[] = [];
  if (isDeliverable) {
    const [project, predecessor] = await Promise.all([
      prisma.project.findUnique({
        where: { id: task.projectId },
        select: {
          dependencyTrackerId: true,
          archivedAt: true,
          serviceType: { select: { name: true } },
          taskGroups: { select: { leadUserId: true, pod: { select: { name: true } } } },
        },
      }),
      task.predecessorTaskId
        ? prisma.task.findUnique({
            where: { id: task.predecessorTaskId },
            select: { group: { select: { leadUserId: true } } },
          })
        : null,
    ]);
    if (project) {
      const home = homeDisciplinePod(project.serviceType.name);
      if (home && home !== podName) {
        waiting.push(...project.taskGroups.filter((g) => g.pod?.name === home).map((g) => g.leadUserId));
      }
      if (
        project.dependencyTrackerId &&
        !project.archivedAt &&
        isCrossDepartmentTask(project.serviceType.name, podName)
      ) {
        waiting.push(project.dependencyTrackerId);
      }
    }
    waiting.push(predecessor?.group?.leadUserId ?? null);
    if (task.createdById !== group.leadUserId && task.createdById !== task.assignedToId) waiting.push(task.createdById);
  }

  const dependencyRecipients = new Set(
    waiting.filter((id): id is string => !!id && id !== actor.id && id !== group?.leadUserId),
  );
  const plainRecipients = [task.createdById, group?.leadUserId].filter(
    (id): id is string => !!id && id !== actor.id && !dependencyRecipients.has(id),
  );

  await Promise.all([
    notifyUsers(plainRecipients, {
      type: "COMPLETED",
      message: `"${task.name}" was marked Completed by ${actor.name}.`,
      relatedTaskId: task.id,
      relatedProjectId: task.projectId,
    }),
    notifyUsers([...dependencyRecipients], {
      type: "DEPENDENCY_COMPLETED",
      message: `${podName} completed "${task.name}" — approved by ${actor.name}.`,
      relatedTaskId: task.id,
      relatedProjectId: task.projectId,
    }),
  ]);
}
