// The "stuck" rule (PRD 8.8 bottleneck), the single source of truth for every dashboard, the Dependency Tracker, sprints
// and the KPIs, so their figures can't drift apart. A display heuristic, not a stored field.

import type { Prisma } from "@/generated/prisma/client";

/** A task In Progress or in Review with no activity for longer than this is stuck. */
const STUCK_DAYS = 3;

const cutoff = (now: Date) => new Date(now.getTime() - STUCK_DAYS * 24 * 60 * 60 * 1000);

/**
 * Add to a task's `select` or `include`: whether anyone commented or logged time since the cutoff. Neither touches the
 * task's own `updatedAt`. A timer counts when it was started or stopped, not for as long as it runs, so one left running
 * by mistake doesn't hide a stuck task.
 */
export const recentActivity = (now: Date) => {
  const since = { gte: cutoff(now) };
  return {
    comments: { where: { createdAt: since }, select: { id: true }, take: 1 },
    timeLogs: { where: { OR: [{ startTime: since }, { endTime: since }] }, select: { id: true }, take: 1 },
  } satisfies Prisma.TaskInclude;
};

/** Takes a task loaded with `recentActivity` for the same `now`. */
export function isStuck(task: { status: string; updatedAt: Date; comments: unknown[]; timeLogs: unknown[] }, now: Date): boolean {
  return (
    (task.status === "IN_PROGRESS" || task.status === "REVIEW") &&
    task.updatedAt < cutoff(now) &&
    task.comments.length === 0 &&
    task.timeLogs.length === 0
  );
}
