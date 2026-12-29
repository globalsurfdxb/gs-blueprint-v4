import "server-only";
import { prisma } from "@/lib/prisma";
import type { CurrentUser } from "@/lib/auth";
import { getDashboardTaskScope } from "@/lib/dashboard";
import { isAdmin } from "@/lib/permissions";
import { MONTH_NAMES } from "@/lib/format";
import { daysOverdue, getLocalDateString } from "@/lib/timezone";

// Same fallback as the rest of the dashboard: an unassigned task is judged by the Dubai HQ day.
const FALLBACK_LOCATION = "DUBAI";

export type TeamProgressRow = {
  /** The pod's id, or "none" for tasks whose team has no pod (or that sit outside any team). */
  id: string;
  name: string;
  /** Tasks due this month, by status. The four buckets add up to `total`. */
  completed: number;
  inProgress: number;
  review: number;
  notStarted: number;
  total: number;
  /** Completed out of total, or null when the team has nothing due this month. */
  percent: number | null;
  /** Every open task past its Due Date, earlier months included, so old work isn't hidden by the monthly view. */
  overdue: number;
};

/** `from` and `to` are the month's first and last day (YYYY-MM-DD), for links to its tasks. */
export type TeamProgressData = { monthLabel: string; from: string; to: string; teams: TeamProgressRow[] };

/**
 * Team Progress on the dashboard: how far each team (pod) is through the tasks due this month. Only for the Super Admin
 * and Manager (null for anyone else, who sees no card). Every team is listed, even with nothing due. Same rules as the
 * rest of the dashboard: archived projects and subtasks are left out, and an On Hold task is never overdue. Statuses are
 * bucketed as in the sprint progress bars (Revision counts as in progress, On Hold as not started).
 */
export async function getTeamProgress(user: CurrentUser): Promise<TeamProgressData | null> {
  if (!isAdmin(user)) return null;
  const now = new Date();

  // The viewer's own calendar month. Due Dates are stored as UTC midnights, so the bounds are too.
  const [year, month] = getLocalDateString(user.location, now).split("-").map(Number);
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const nextMonth = new Date(Date.UTC(year, month, 1));

  const [pods, tasks] = await Promise.all([
    prisma.pod.findMany({ select: { id: true, name: true } }),
    prisma.task.findMany({
      where: {
        ...getDashboardTaskScope(user),
        parentTaskId: null,
        // This month's tasks, plus older open ones for the overdue count.
        dueDate: { lt: nextMonth },
        OR: [{ dueDate: { gte: monthStart } }, { status: { notIn: ["COMPLETED", "ON_HOLD"] } }],
      },
      select: {
        status: true,
        dueDate: true,
        assignedTo: { select: { location: true } },
        group: { select: { podId: true } },
      },
    }),
  ]);

  const emptyRow = (id: string, name: string): TeamProgressRow => ({
    id,
    name,
    completed: 0,
    inProgress: 0,
    review: 0,
    notStarted: 0,
    total: 0,
    percent: null,
    overdue: 0,
  });
  const rows = new Map(pods.map((p) => [p.id, emptyRow(p.id, p.name)]));
  const noTeam = emptyRow("none", "No team");

  for (const t of tasks) {
    const row = rows.get(t.group?.podId ?? "") ?? noTeam;
    if (t.dueDate >= monthStart) {
      row.total += 1;
      if (t.status === "COMPLETED") row.completed += 1;
      else if (t.status === "REVIEW") row.review += 1;
      else if (t.status === "IN_PROGRESS" || t.status === "REVISION") row.inProgress += 1;
      else row.notStarted += 1; // NEW, ON_HOLD
    }
    if (t.status !== "COMPLETED" && t.status !== "ON_HOLD") {
      const late = daysOverdue(t.dueDate, t.assignedTo?.location ?? FALLBACK_LOCATION, now);
      if (late !== null && late > 0) row.overdue += 1;
    }
  }

  // Rounded like the app's other percentages, but 100% only when everything really is done.
  const withPercent = (r: TeamProgressRow): TeamProgressRow => {
    if (r.total === 0) return r;
    const percent = Math.round((r.completed / r.total) * 100);
    return { ...r, percent: r.completed < r.total ? Math.min(percent, 99) : percent };
  };
  const teams = [...rows.values()]
    .map(withPercent)
    // Most overdue first; then teams with work this month, least complete first; then by name.
    .sort((a, b) => b.overdue - a.overdue || (a.percent ?? 101) - (b.percent ?? 101) || a.name.localeCompare(b.name));
  if (noTeam.total > 0 || noTeam.overdue > 0) teams.push(withPercent(noTeam));

  const day = (d: Date) => d.toISOString().slice(0, 10);
  return {
    monthLabel: `${MONTH_NAMES[month - 1]} ${year}`,
    from: day(monthStart),
    to: day(new Date(nextMonth.getTime() - 24 * 60 * 60 * 1000)),
    teams,
  };
}
