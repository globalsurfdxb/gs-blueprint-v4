// Roles as Admin → Roles & Permissions shows them: the seven built-in roles plus any custom role an
// Admin adds.
//
// Each role has two halves:
//   1. Account-wide permissions (catalog.ts keys) — editable per role. Built-in roles store them in
//      role_permissions; a custom role in custom_role_permissions.
//   2. Team/cluster authority — what the role may do inside its own cluster, team or tasks. That is
//      relational and stays in permissions.ts; ROLE_AUTHORITY below only DESCRIBES it, read-only.
//      A custom role has no authority of its own: it takes its built-in base role's, because a user
//      holding it has UserRole.role = that base role.
//
// Pure data + pure functions — safe to import from client components.

import { isPermissionKey, PERMISSION, type PermissionKey } from "@/lib/access/catalog";
import { ROLE_VALUES, type RoleValue } from "@/lib/user-roles";

/** Super Admin (ADMIN) and Manager are locked: each always holds every permission, so neither can be locked out.
 * (What a Manager can't do — Users & Roles, Roles & Permissions, Backups — is fixed in code by isSuperAdmin, not by
 * permissions.) */
export type EditableRole = Exclude<RoleValue, "ADMIN" | "MANAGER">;

export const EDITABLE_ROLES = ROLE_VALUES.filter((r): r is EditableRole => r !== "ADMIN" && r !== "MANAGER");

export function isEditableRole(value: string): value is EditableRole {
  return (EDITABLE_ROLES as readonly string[]).includes(value);
}

/** A custom role can be based on any built-in role except Super Admin and Manager (which already hold everything). */
export const CUSTOM_ROLE_BASES = EDITABLE_ROLES;

/** Built-in roles in the URL: /admin/roles/cluster-head. Custom roles use their id. */
export function roleSlug(role: RoleValue) {
  return role.toLowerCase().replace(/_/g, "-");
}

export function roleFromSlug(slug: string): RoleValue | null {
  return ROLE_VALUES.find((r) => roleSlug(r) === slug) ?? null;
}

/** One line per built-in role: who it is for. Shown in the role list and the "Based on" picker. */
export const ROLE_SUMMARY: Record<RoleValue, string> = {
  ADMIN: "Full access to everything, agency-wide, including users, roles and backups.",
  MANAGER: "Runs the whole agency day to day: every project, client and team. Users, roles and backups stay with the Super Admin.",
  CLUSTER_HEAD: "Oversees every project and team in one cluster.",
  LEAD: "Runs their own team's Task Groups, assigns and reviews work.",
  ACCOUNT_CLIENT_SERVICES: "Oversees a cluster's projects for the client; can be a Dependency Tracker.",
  CONTRIBUTOR: "Works on the tasks assigned to them.",
  ACCOUNTANT: "Client and project intake; not tied to a cluster or team.",
};

/** Where a role sits: what the user page asks for when someone is given it. */
export const ROLE_SCOPE: Record<RoleValue, string> = {
  ADMIN: "Agency-wide",
  MANAGER: "Agency-wide",
  CLUSTER_HEAD: "One cluster (optionally limited to some pods)",
  LEAD: "One cluster, optionally one team",
  ACCOUNT_CLIENT_SERVICES: "One cluster, or none (Dependency Tracker coordinator)",
  CONTRIBUTOR: "One cluster, optionally one team",
  ACCOUNTANT: "Agency-wide",
};

/**
 * Each role's original permissions — the rows the migrations insert, and what "Restore" puts back.
 * Keep in step with migrations 20261215120000 (role_permissions) and 20261216120000 (Manage Task
 * Templates for Leads and Cluster Heads). View KPIs is off for every role until a Super Admin turns it on.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<EditableRole, PermissionKey[]> = {
  CLUSTER_HEAD: [
    PERMISSION.VIEW_DASHBOARD,
    PERMISSION.VIEW_REPORTS,
    PERMISSION.VIEW_HOURS_REPORT,
    PERMISSION.MANAGE_TASK_TEMPLATES,
  ],
  LEAD: [PERMISSION.VIEW_HOURS_REPORT, PERMISSION.MANAGE_TASK_TEMPLATES],
  ACCOUNT_CLIENT_SERVICES: [PERMISSION.VIEW_REPORTS, PERMISSION.VIEW_HOURS_REPORT],
  CONTRIBUTOR: [PERMISSION.VIEW_HOURS_REPORT],
  ACCOUNTANT: [PERMISSION.CREATE_PROJECTS, PERMISSION.CREATE_CLIENTS],
};

/** Plain-language summary of each role's team/cluster authority (fixed in code, shown read-only). */
export const ROLE_AUTHORITY: Record<RoleValue, string[]> = {
  ADMIN: [
    "Full access to everything, agency-wide.",
    "Always holds every permission. This can't be changed, so a Super Admin can never be locked out.",
    "The only role that manages people and access: Users & Roles (adding, changing and removing users, their roles, passwords and co-Lead links), Roles & Permissions, and Backups.",
    "There is always at least one active Super Admin: the last one can't be deactivated or given another role.",
  ],
  MANAGER: [
    "Everything a Super Admin does day to day, agency-wide: every project, client, task, dashboard, report and setting.",
    "Doesn't manage people or access: no Users & Roles, Roles & Permissions or Backups. They change their own password from their profile.",
  ],
  CLUSTER_HEAD: [
    "Sees every project in their cluster. With a pod restriction, only the projects and teams in their selected pods.",
    "Attaches and removes Task Groups, assigns Account Managers and Dependency Trackers, and manages milestones, the project team and sprints on those projects.",
    "Can move tasks between projects within their authority.",
    "Oversees the Content Calendar where their cluster covers the Social Media team: can update the Arabic content status and raise urgent calendar tasks there.",
    "When their cluster (or pod restriction) covers the Social Media team, also gets the Urgent list (sidebar and dashboard) to follow those requests. No other role has the list; the Team Leads a request concerns see it on their dashboard.",
  ],
  LEAD: [
    "Runs their own Task Group(s): assigns work, and reviews and approves the team's tasks in My Reviews.",
    "Manages milestones, the project team and sprints on projects where they lead a group.",
    "Sees only projects they lead a group on, have tasks in, or are on the team of — not the whole cluster.",
    "A Social Media Lead also owns that project's Monthly Brief and Content Calendar.",
    "Sees the Social Media Cluster Head's urgent requests on their dashboard: a Content or Design Lead those sent to their team, a Social Media Lead those raised from their project's Content Calendar.",
  ],
  ACCOUNT_CLIENT_SERVICES: [
    "Oversees every project in their cluster, plus any project they are Account Manager of.",
    "Attaches and removes Task Groups, and manages milestones and the project team on those projects.",
    "Can be named a project's Dependency Tracker.",
    "Without a cluster, the user is a Dependency Tracker coordinator: they see only the Dependency Tracker, and this role's permissions don't apply to them.",
  ],
  CONTRIBUTOR: [
    "Works on the tasks assigned to them: moves them forward, logs time and submits them for review.",
    "Can create tasks for themselves in their own team's groups.",
    "Sees only projects they have tasks in or are on the team of.",
  ],
  ACCOUNTANT: [
    "Not tied to a cluster or team: handles client and project intake.",
  ],
};

/**
 * Does this role assignment take its role's account-wide permissions? Super Admin and Manager need none
 * (isAdmin already passes every check for both), and a cluster-less Account/Client Services user — the Dependency
 * Tracker coordinator — never had the ACS oversight permissions, so it gets none of them.
 */
export function roleTakesPermissions(role: { role: string; clusterId: string | null }) {
  if (role.role === "ADMIN" || role.role === "MANAGER") return false;
  if (role.role === "ACCOUNT_CLIENT_SERVICES" && role.clusterId == null) return false;
  return true;
}

type RoleAssignment = {
  role: string;
  clusterId: string | null;
  customRoleId?: string | null;
  /** Present when the user holds a custom role: its permissions replace the base role's. */
  customRole?: { permissions: { permission: string }[] } | null;
};

/** A Permission Set switched on for a role (role_access_roles), with the set's permission keys. */
export type RoleSetLink = {
  role: string | null;
  customRoleId: string | null;
  accessRoleId: string;
  name: string;
  permissions: string[];
};

/** The Permission Sets switched on for the role this assignment holds. A built-in role's sets apply only
 * to people on the built-in role itself; a custom role has its own (like its own permissions). */
export function setLinksOfAssignment(
  assignment: { role: string; customRoleId?: string | null },
  links: RoleSetLink[],
): RoleSetLink[] {
  return assignment.customRoleId
    ? links.filter((l) => l.customRoleId === assignment.customRoleId)
    : links.filter((l) => l.customRoleId === null && l.role === assignment.role);
}

/**
 * The account-wide permissions one role assignment gives: a custom role's own permissions, otherwise
 * the built-in role's role_permissions rows, plus the permissions of every Permission Set switched on
 * for that role. None for Admin (isAdmin passes every check) or a cluster-less Account/Client Services
 * user — for custom roles based on ACS too.
 */
export function permissionsOfAssignment(
  assignment: RoleAssignment,
  rolePermissionRows: { role: string; permission: string }[],
  roleSetLinks: RoleSetLink[] = [],
): string[] {
  if (!roleTakesPermissions(assignment)) return [];
  const own = assignment.customRole
    ? assignment.customRole.permissions.map((p) => p.permission)
    : rolePermissionRows.filter((row) => row.role === assignment.role).map((row) => row.permission);
  const fromSets = setLinksOfAssignment(assignment, roleSetLinks).flatMap((l) => l.permissions);
  return [...new Set([...own, ...fromSets])];
}

/**
 * Everything a user holds: the permissions their role grants — its own and those of the Permission Sets switched on
 * for it. Access comes from the role alone; Permission Sets once given to individual people (user_access_roles)
 * are no longer read. Unknown keys (one removed from the catalog) are dropped. Used by getCurrentUser — the one
 * place a user's permissions are worked out.
 */
export function resolvePermissions(
  roles: RoleAssignment[],
  rolePermissionRows: { role: string; permission: string }[],
  roleSetLinks: RoleSetLink[],
): PermissionKey[] {
  const fromRoles = roles.flatMap((r) => permissionsOfAssignment(r, rolePermissionRows, roleSetLinks));
  return [...new Set(fromRoles)].filter(isPermissionKey);
}
