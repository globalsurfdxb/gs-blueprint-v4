import type { CurrentUser } from "@/lib/auth";
import {
  isAdmin,
  isSuperAdmin,
  isLead,
  isDependencyCoordinator,
  canManageClients,
  canCreateClient,
  hasPersonalTaskList,
  seesTeamTasks,
  canCreateProject,
  canAccessContentCalendar,
  canViewDashboard,
  canViewHoursReport,
  canViewKpis,
  canViewReports,
  canSearch,
  canManageContentTypes,
  canManageBugTracking,
  canManageContentBody,
  canManageSprintWorkflow,
  canManageTaskTemplates,
} from "@/lib/permissions";

export type NavItem = {
  label: string;
  href: string;
  /** Optional group heading; the sidebar renders it above the first item of each new section. */
  section?: string;
  /** Optional count shown as a red badge beside the label (e.g. open urgent tasks). */
  badge?: number;
};

/** Entries for the header's "+ New" menu — only creation flows this user may actually use, so the
 * menu never offers a link that would bounce them. Mirrors the guards on each /new page. */
export function getQuickCreateItems(user: CurrentUser): NavItem[] {
  if (isDependencyCoordinator(user)) return [];
  const items: NavItem[] = [];
  if (canCreateProject(user)) items.push({ label: "New Project", href: "/projects/new" });
  if (canCreateClient(user)) items.push({ label: "New Client", href: "/clients/new" });
  if (isSuperAdmin(user)) {
    items.push({ label: "New User", href: "/admin/users/new" });
    items.push({ label: "Import Users", href: "/admin/users/import" });
  }
  return items;
}

/** The Studio Intake Queue lands in a later sprint per the PRD's build sequence (Section 13);
 * Dashboards, Reports, and Search arrived in Sprint 3. */
export function getNavItems(
  user: CurrentUser,
  opts: { isDependencyTracker?: boolean; hasSprints?: boolean; hasBugs?: boolean; urgentCount?: number } = {},
): NavItem[] {
  // A view-only Dependency Tracker coordinator (cluster-less ACS, e.g. Vidhukrishna) has no
  // delivery involvement — Projects, My Tasks and Clients would all be empty for them. Their
  // only surface is the Dependency Tracker, so give them just that rather than dead-end tabs.
  if (isDependencyCoordinator(user)) {
    return [
      { label: "Dashboard", href: "/dependencies" },
      { label: "Dependency Tracker", href: "/dependencies/tracker" },
      { label: "Projects", href: "/dependencies/projects" },
    ];
  }

  const items: NavItem[] = [];

  // Dashboard landing: Admin + Cluster Head get the oversight view, a Lead gets their own
  // "My Team" roll-up. Everyone else's home is their task list, so no Dashboard nav item
  // that would just bounce them.
  if (canViewDashboard(user) || isLead(user)) {
    items.push({ label: "Dashboard", href: "/" });
  }

  // Urgent: shown near the top, with a live count, whenever this person has open urgent tasks in scope — only ever
  // the Social Media Cluster Head (see canSeeUrgentTasks in lib/urgent-tasks.ts). Same "appears when relevant"
  // pattern as Sprints and Bugs.
  if (opts.urgentCount && opts.urgentCount > 0) {
    items.push({ label: "Urgent", href: "/urgent", badge: opts.urgentCount });
  }

  // Dependency Tracker (PRD 8.13): shown to any non-coordinator who also holds a designation.
  if (opts.isDependencyTracker) {
    items.push({ label: "Dependency Tracker", href: "/dependencies" });
  }

  items.push({ label: "Projects", href: "/projects" });
  if (hasPersonalTaskList(user)) {
    items.push({ label: seesTeamTasks(user) ? "Tasks" : "My Tasks", href: "/my-tasks" });
  }

  // Sprints: only for people who actually have sprint work (a Sprint-enabled project in scope).
  if (opts.hasSprints) {
    items.push({ label: "Sprints", href: "/sprints" });
  }

  // Bugs: for the teams that have Bug Tracking switched on (see getBugAccess).
  if (opts.hasBugs) {
    items.push({ label: "Bugs", href: "/bugs" });
  }

  if (isLead(user)) {
    items.push({ label: "My Reviews", href: "/my-reviews" });
  }

  if (canViewHoursReport(user) || canViewReports(user)) {
    items.push({ label: "Reports", href: "/reports" });
  }

  if (canViewKpis(user)) {
    items.push({ label: "KPIs", href: "/kpis" });
  }

  if (canSearch(user)) {
    items.push({ label: "Search", href: "/search" });
  }

  if (canAccessContentCalendar(user)) {
    items.push({ label: "Content Calendar", href: "/content-calendar" });
  }

  // Accountant can't manage existing clients, but still needs the nav path to reach
  // New Client for intake.
  if (canManageClients(user) || canCreateClient(user)) {
    items.push({ label: "Clients", href: "/clients" });
  }

  // Admin pages. Sprint Templates and the four discipline settings pages can also be granted to
  // non-Admins (role or Permission Set), so each shows to whoever passes its own gate — under
  // "Settings" for them.
  // A Manager sees the Admin section too, minus Users & Roles, Roles & Permissions and Backups (Super Admin only).
  const admin = isAdmin(user);
  const superAdmin = isSuperAdmin(user);
  const section = admin ? "Admin" : "Settings";
  if (superAdmin) items.push({ label: "Users & Roles", href: "/admin/users", section });
  if (superAdmin) items.push({ label: "Roles & Permissions", href: "/admin/roles", section });
  if (admin) items.push({ label: "Industries", href: "/admin/industries", section });
  if (canManageTaskTemplates(user)) items.push({ label: "Sprint Templates", href: "/admin/task-templates", section });
  if (canManageContentTypes(user)) items.push({ label: "Content Types", href: "/admin/content-types", section });
  if (canManageBugTracking(user)) items.push({ label: "Bug Tracking", href: "/admin/bug-tracking", section });
  if (canManageContentBody(user)) items.push({ label: "Content Body", href: "/admin/content-body", section });
  if (canManageSprintWorkflow(user)) items.push({ label: "Sprint Workflow", href: "/admin/sprint-workflow", section });
  if (superAdmin) items.push({ label: "Backups", href: "/admin/backups", section });

  return items;
}
