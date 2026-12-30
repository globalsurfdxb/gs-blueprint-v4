import "server-only";
import { prisma } from "@/lib/prisma";
import { getLocalDateString } from "@/lib/timezone";
import { AGENCY_LOCATION } from "@/lib/kpi/periods";

/**
 * Save how ended sprints stood, a row per team: once, because unfinished tasks are usually moved to the next sprint
 * afterwards. Runs when a sprint is marked Completed (`sprintId`), and nightly for sprints whose end date has passed.
 * A sprint that was never started has no result, and bugs are not counted.
 */
export async function recordSprintResults(now = new Date(), sprintId?: string) {
  const today = new Date(`${getLocalDateString(AGENCY_LOCATION, now)}T00:00:00Z`);
  const sprints = await prisma.sprint.findMany({
    where: {
      status: { not: "PLANNED" },
      results: { none: {} },
      ...(sprintId ? { id: sprintId } : { endDate: { lt: today } }),
    },
    select: {
      id: true,
      endDate: true,
      tasks: {
        where: { parentTaskId: null, taskType: "STANDARD" },
        select: { status: true, completedAt: true, group: { select: { podId: true } }, assignedTo: { select: { location: true } } },
      },
    },
  });
  const rows = sprints.flatMap((s) => {
    const end = s.endDate.toISOString().slice(0, 10);
    const teams = new Map<string, { completed: number; total: number }>();
    for (const t of s.tasks) {
      const team = teams.get(t.group?.podId ?? "") ?? { completed: 0, total: 0 };
      team.total += 1;
      if (t.status === "COMPLETED" && t.completedAt && getLocalDateString(t.assignedTo?.location ?? AGENCY_LOCATION, t.completedAt) <= end) {
        team.completed += 1;
      }
      teams.set(t.group?.podId ?? "", team);
    }
    return [...teams].map(([podId, team]) => ({ sprintId: s.id, podId, ...team, recordedAt: now }));
  });
  if (rows.length > 0) await prisma.sprintResult.createMany({ data: rows, skipDuplicates: true });
}
