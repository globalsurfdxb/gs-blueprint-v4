// The permission catalog — the account-wide permissions an Admin can switch on or off.
//
// A permission here is a FLAT, account-level capability: held or not, independent of any specific
// project/task/cluster. A user holds one when EITHER their base role grants it (Admin → Roles &
// Permissions, stored in role_permissions) OR an assigned Permission Set (an Access Role) does.
// Admin always holds every one. Scoped, relational authority (Cluster Head of a cluster, Lead of a
// group, task ownership, pod restrictions…) is NOT modelled here — it stays in permissions.ts.
//
// Every key below maps to an enforced check in permissions.ts (`isAdmin(user) || hasPermission(user,
// …)`). You cannot grant a capability that nothing enforces, so this catalog is the single source of
// truth for what a role or a Permission Set may contain. To add a permission:
//   1. add an entry here, 2. make the matching can* function read it with hasPermission,
//   3. if any role held that capability before, add a migration that inserts its role_permissions
//      rows, so nobody loses access when it ships.
//
// This module is pure data — safe to import from client components (the admin picker UI).

export const PERMISSION = {
  VIEW_DASHBOARD: "VIEW_DASHBOARD",
  VIEW_REPORTS: "VIEW_REPORTS",
  VIEW_HOURS_REPORT: "VIEW_HOURS_REPORT",
  VIEW_KPIS: "VIEW_KPIS",
  CREATE_PROJECTS: "CREATE_PROJECTS",
  CREATE_CLIENTS: "CREATE_CLIENTS",
  MANAGE_CLIENTS: "MANAGE_CLIENTS",
  MANAGE_SPRINT_WORKFLOW: "MANAGE_SPRINT_WORKFLOW",
  MANAGE_CONTENT_TYPES: "MANAGE_CONTENT_TYPES",
  MANAGE_BUG_TRACKING: "MANAGE_BUG_TRACKING",
  MANAGE_CONTENT_BODY: "MANAGE_CONTENT_BODY",
  MANAGE_TASK_TEMPLATES: "MANAGE_TASK_TEMPLATES",
  QA_CLOSE_BUGS: "QA_CLOSE_BUGS",
} as const;

export type PermissionKey = (typeof PERMISSION)[keyof typeof PERMISSION];

export type PermissionDef = {
  key: PermissionKey;
  label: string;
  group: string;
  /** What granting it actually does — written for the Admin choosing it. */
  description: string;
};

export const PERMISSION_CATALOG: PermissionDef[] = [
  {
    key: PERMISSION.VIEW_DASHBOARD,
    label: "View Dashboard",
    group: "Oversight",
    description:
      "The oversight Dashboard for their own cluster. No effect for a role without a cluster.",
  },
  {
    key: PERMISSION.VIEW_REPORTS,
    label: "View Reports",
    group: "Oversight",
    description:
      "Overdue, Time by Client and the other reports, for their own cluster.",
  },
  {
    key: PERMISSION.VIEW_HOURS_REPORT,
    label: "View Hours Report",
    group: "Oversight",
    description:
      "Timesheet hours: Contributors see their own, Leads their team's, others their cluster's.",
  },
  {
    key: PERMISSION.VIEW_KPIS,
    label: "View KPIs",
    group: "Oversight",
    description:
      "KPIs: Contributors see their own, Leads also their team's, Cluster Heads their cluster's.",
  },
  {
    key: PERMISSION.CREATE_PROJECTS,
    label: "Create Projects",
    group: "Creation",
    description: "Create new projects.",
  },
  {
    key: PERMISSION.CREATE_CLIENTS,
    label: "Create Clients",
    group: "Creation",
    description: "Create new client records.",
  },
  {
    key: PERMISSION.MANAGE_CLIENTS,
    label: "Manage Clients",
    group: "Creation",
    description: "Open and edit every client in the Clients module.",
  },
  {
    key: PERMISSION.MANAGE_SPRINT_WORKFLOW,
    label: "Manage Sprint Workflow",
    group: "Settings",
    description: "Turn Sprint Workflow on or off per discipline.",
  },
  {
    key: PERMISSION.MANAGE_CONTENT_TYPES,
    label: "Manage Content Types",
    group: "Settings",
    description: "Edit Content Types and the lead times behind Content/Design due dates.",
  },
  {
    key: PERMISSION.MANAGE_BUG_TRACKING,
    label: "Manage Bug Tracking",
    group: "Settings",
    description: "Turn Bug Tracking on or off per discipline.",
  },
  {
    key: PERMISSION.MANAGE_CONTENT_BODY,
    label: "Manage Content Body",
    group: "Settings",
    description: "Turn the Content Body field on or off per discipline.",
  },
  {
    key: PERMISSION.MANAGE_TASK_TEMPLATES,
    label: "Manage Sprint Templates",
    group: "Settings",
    description: "Edit their own team's sprint templates (Cluster Heads: every team in their cluster).",
  },
  {
    key: PERMISSION.QA_CLOSE_BUGS,
    label: "QA — Close / Reopen Bugs",
    group: "Bug Tracking",
    description:
      "Close or reopen bugs that are Ready for Retest, in bug-tracking teams they belong to.",
  },
];

const VALID_KEYS = new Set<string>(PERMISSION_CATALOG.map((p) => p.key));

/** True for a string that is a current, enforced permission key. Used to drop any stale key that
 * lingers in the database after a permission is removed from the catalog. */
export function isPermissionKey(value: string): value is PermissionKey {
  return VALID_KEYS.has(value);
}

/** Catalog entries grouped by their `group`, in first-seen order — for the admin picker UI. */
export function permissionsByGroup(): { group: string; items: PermissionDef[] }[] {
  const order: string[] = [];
  const map = new Map<string, PermissionDef[]>();
  for (const p of PERMISSION_CATALOG) {
    if (!map.has(p.group)) {
      map.set(p.group, []);
      order.push(p.group);
    }
    map.get(p.group)!.push(p);
  }
  return order.map((group) => ({ group, items: map.get(group)! }));
}

/** Human labels for a set of keys (unknown/stale keys are skipped), in catalog order. */
export function labelsFor(keys: Iterable<string>): string[] {
  const set = new Set(keys);
  return PERMISSION_CATALOG.filter((p) => set.has(p.key)).map((p) => p.label);
}
