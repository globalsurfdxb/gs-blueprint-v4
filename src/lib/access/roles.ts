// Base roles as Admin → Roles & Permissions shows them.
//
// Each role has two halves:
//   1. Account-wide permissions (catalog.ts keys) — editable per role, stored in role_permissions.
//   2. Team/cluster authority — what the role may do inside its own cluster, team or tasks. That is
//      relational and stays in permissions.ts; ROLE_AUTHORITY below only DESCRIBES it, read-only.
//
// Pure data + pure functions — safe to import from client components.

import { isPermissionKey, PERMISSION, type PermissionKey } from "@/lib/access/catalog";
import { ROLE_VALUES, type RoleValue } from "@/lib/user-roles";

/** Admin is locked: it always holds every permission, so an Admin can never be locked out. */
export type EditableRole = Exclude<RoleValue, "ADMIN">;

export const EDITABLE_ROLES = ROLE_VALUES.filter((r): r is EditableRole => r !== "ADMIN");

export function isEditableRole(value: string): value is EditableRole {
  return (EDITABLE_ROLES as readonly string[]).includes(value);
}

/**
 * Each role's original permissions — the rows the migrations insert, and what "Restore" puts back.
 * Keep in step with migrations 20261215120000 (role_permissions) and 20261216120000 (Manage Task
 * Templates for Leads and Cluster Heads).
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
    "Always holds every permission. This can't be changed, so an Admin can never be locked out.",
  ],
  CLUSTER_HEAD: [
    "Sees every project in their cluster. With a pod restriction, only the projects and teams in their selected pods.",
    "Attaches and removes Task Groups, assigns Account Managers and Dependency Trackers, and manages milestones, the project team and sprints on those projects.",
    "Can move tasks between projects within their authority.",
    "Oversees the Content Calendar where their cluster covers the Social Media team, and can raise urgent calendar tasks there.",
    "When limited to the Social Media team, also gets the Urgent list (sidebar and dashboard) to follow those requests. No other role has it.",
  ],
  LEAD: [
    "Runs their own Task Group(s): assigns work, and reviews and approves the team's tasks in My Reviews.",
    "Manages milestones, the project team and sprints on projects where they lead a group.",
    "Sees only projects they lead a group on, have tasks in, or are on the team of — not the whole cluster.",
    "A Social Media Lead also owns that project's Monthly Brief and Content Calendar.",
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
 * Does this role assignment take its role's account-wide permissions? Admin needs none (isAdmin
 * already passes every check), and a cluster-less Account/Client Services user — the Dependency
 * Tracker coordinator — never had the ACS oversight permissions, so it gets none of them.
 */
export function roleTakesPermissions(role: { role: string; clusterId: string | null }) {
  if (role.role === "ADMIN") return false;
  if (role.role === "ACCOUNT_CLIENT_SERVICES" && role.clusterId == null) return false;
  return true;
}

/**
 * Everything a user holds: the permissions their base role grants (from the role_permissions rows)
 * plus those of every assigned Permission Set. Unknown keys (one removed from the catalog) are
 * dropped. Used by getCurrentUser — the one place a user's permissions are worked out.
 */
export function resolvePermissions(
  roles: { role: string; clusterId: string | null }[],
  rolePermissionRows: { role: string; permission: string }[],
  setPermissions: string[],
): PermissionKey[] {
  const roleNames = new Set(roles.filter(roleTakesPermissions).map((r) => r.role));
  const fromRoles = rolePermissionRows.filter((row) => roleNames.has(row.role)).map((row) => row.permission);
  return [...new Set([...fromRoles, ...setPermissions])].filter(isPermissionKey);
}
