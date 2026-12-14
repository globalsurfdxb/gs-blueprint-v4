import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getNavItems, getQuickCreateItems } from "@/lib/nav";
import { prisma } from "@/lib/prisma";
import { AppShell } from "@/components/app-shell";
import { getSprintProjectIds } from "@/lib/sprint-dashboard";
import { getBugAccess } from "@/lib/bug-access";
import { RESOLVED_REMINDER, teamUpdate } from "@/lib/notification-scope";
import { countUrgentTasks } from "@/lib/urgent-tasks";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  const [unreadCount, openLog, dependencyTrackerCount, sprintProjectIds, bugAccess, urgentCount] = await Promise.all([
    prisma.notification.count({
      // The badge counts MY unread notifications — not team updates about other people's tasks, and not
      // reminders for tasks that have since been completed.
      where: { userId: user.id, isRead: false, NOT: [RESOLVED_REMINDER, teamUpdate(user.id)] },
    }),
    // The one running timer for this user, if any (endTime = null) — surfaced as a
    // live pill in the header so a forgotten running timer is visible from any page.
    prisma.timeLog.findFirst({
      where: { userId: user.id, endTime: null },
      select: {
        startTime: true,
        task: { select: { id: true, name: true, projectId: true } },
      },
    }),
    // Does this user hold any Dependency Tracker designation? Drives the nav item (PRD 8.13).
    prisma.project.count({ where: { dependencyTrackerId: user.id, archivedAt: null } }),
    // Sprint-enabled projects this user has work in / oversees — drives the Sprints menu item.
    getSprintProjectIds(user),
    // Bug-tracking teams this user is part of — drives the Bugs menu item.
    getBugAccess(user),
    // Open urgent tasks in this user's scope — drives the Urgent menu item and its count badge. Always 0 except for
    // the Social Media Cluster Head, the one role with the Urgent list (canSeeUrgentTasks).
    countUrgentTasks(user),
  ]);

  const navItems = getNavItems(user, { isDependencyTracker: dependencyTrackerCount > 0, hasSprints: sprintProjectIds.length > 0,
    hasBugs: bugAccess.groupIds.length > 0,
    urgentCount,
  });
  const quickCreateItems = getQuickCreateItems(user);

  const runningTimer = openLog
    ? {
        taskId: openLog.task.id,
        projectId: openLog.task.projectId,
        taskName: openLog.task.name,
        startedAtMs: openLog.startTime.getTime(),
      }
    : null;

  return (
    <AppShell
      navItems={navItems}
      quickCreateItems={quickCreateItems}
      userName={user.name}
      userEmail={user.email}
      unreadCount={unreadCount}
      runningTimer={runningTimer}
    >
      {children}
    </AppShell>
  );
}
