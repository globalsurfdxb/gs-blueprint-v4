import "server-only";
import { prisma } from "@/lib/prisma";
import { daysOverdue, getLocalDateString } from "@/lib/timezone";
import type { Prisma } from "@/generated/prisma/client";

// Whether a project is on track (PRD 8.8): shared by the dashboard's Project health card and the Projects page's Health
// filter it opens, so the number on the card is always the number of projects listed.

/** Health only applies to projects still being worked on. */
export const HEALTH_STATUSES = ["PLANNING", "ACTIVE", "PAUSED"] as const;

// An unassigned task, and a project's own deadline, are judged by the agency's Dubai HQ day.
const FALLBACK_LOCATION = "DUBAI";

export const HEALTH_SELECT = {
  deadline: true,
  tasks: {
    where: { parentTaskId: null, status: { notIn: ["COMPLETED", "ON_HOLD"] } },
    select: { dueDate: true, assignedTo: { select: { location: true } } },
  },
} satisfies Prisma.ProjectSelect;

/** Not on track = it has an overdue task, or its own deadline has passed. */
export function isProjectOnTrack(p: Prisma.ProjectGetPayload<{ select: typeof HEALTH_SELECT }>, now: Date): boolean {
  if (p.deadline && p.deadline.toISOString().slice(0, 10) < getLocalDateString(FALLBACK_LOCATION, now)) return false;
  return p.tasks.every((t) => {
    const late = daysOverdue(t.dueDate, t.assignedTo?.location ?? FALLBACK_LOCATION, now);
    return late === null || late <= 0;
  });
}

/** On track or not, for those of the given projects that are still being worked on. */
export async function projectHealth(projectIds: string[], now: Date): Promise<Map<string, boolean>> {
  const projects = await prisma.project.findMany({
    where: { id: { in: projectIds }, status: { in: [...HEALTH_STATUSES] } },
    select: { id: true, ...HEALTH_SELECT },
  });
  return new Map(projects.map((p) => [p.id, isProjectOnTrack(p, now)]));
}
