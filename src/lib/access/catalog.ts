// The Access-Role permission catalog.
//
// An "Access Role" (admin-managed, AWS-IAM-style) is a named bundle of PERMISSIONS that an Admin
// assigns to users. A permission here is a FLAT, account-level capability — one that is either
// held or not, independent of any specific project/task/cluster. Scoped, relational authority
// (Cluster Head of a cluster, Lead of a group, task ownership, pod restrictions…) is NOT modelled
// here — it stays in the base-role engine in permissions.ts.
//
// Every key below maps to exactly one enforced check in permissions.ts (see hasPermission + the
// `|| hasPermission(user, …)` lines). You cannot grant a capability that nothing enforces, so this
// catalog is the single source of truth for what an Access Role may contain. To add a permission:
//   1. add an entry here, 2. OR it into the matching can* function, 3. (no migration needed).
//
// This module is pure data — safe to import from client components (the admin picker UI).

export const PERMISSION = {
  VIEW_DASHBOARD: "VIEW_DASHBOARD",
  VIEW_REPORTS: "VIEW_REPORTS",
  CREATE_PROJECTS: "CREATE_PROJECTS",
  CREATE_CLIENTS: "CREATE_CLIENTS",
  MANAGE_CLIENTS: "MANAGE_CLIENTS",
  MANAGE_SPRINT_WORKFLOW: "MANAGE_SPRINT_WORKFLOW",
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
      "Grants the oversight Dashboard, scoped to the user's own cluster. (Admins and Cluster Heads already have it.)",
  },
  {
    key: PERMISSION.VIEW_REPORTS,
    label: "View Reports",
    group: "Oversight",
    description:
      "Grants the Reports module, scoped to the user's own cluster. Each report still scopes its own rows to the viewer.",
  },
  {
    key: PERMISSION.CREATE_PROJECTS,
    label: "Create Projects",
    group: "Creation",
    description: "Lets the user create new projects. (Normally Admin and Accountant only.)",
  },
  {
    key: PERMISSION.CREATE_CLIENTS,
    label: "Create Clients",
    group: "Creation",
    description: "Lets the user originate new client records. (Normally Admin and Accountant only.)",
  },
  {
    key: PERMISSION.MANAGE_CLIENTS,
    label: "Manage Clients",
    group: "Creation",
    description: "Lets the user view and edit the Clients module. (Normally Admin only.)",
  },
  {
    key: PERMISSION.MANAGE_SPRINT_WORKFLOW,
    label: "Manage Sprint Workflow",
    group: "Settings",
    description:
      "Lets the user turn Sprint Workflow on/off per discipline in Admin settings. (Normally Admin only.)",
  },
  {
    key: PERMISSION.QA_CLOSE_BUGS,
    label: "QA — Close / Reopen Bugs",
    group: "Bug Tracking",
    description:
      "The QA-tester power: close or reopen a bug once it is Ready for Retest, on bug-tracking teams the user belongs to. Stays scoped to their own team.",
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
