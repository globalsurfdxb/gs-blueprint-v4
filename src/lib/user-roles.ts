// Role vocabulary shared by the user create/edit actions and the bulk import, so the cluster/pod
// rules can't drift between the two paths.

export const ROLE_VALUES = [
  "ADMIN",
  "MANAGER",
  "CLUSTER_HEAD",
  "LEAD",
  "ACCOUNT_CLIENT_SERVICES",
  "CONTRIBUTOR",
  "ACCOUNTANT",
] as const;

export type RoleValue = (typeof ROLE_VALUES)[number];

export const ROLE_LABELS: Record<RoleValue, string> = {
  ADMIN: "Super Admin",
  MANAGER: "Manager",
  CLUSTER_HEAD: "Cluster Head",
  LEAD: "Lead",
  ACCOUNT_CLIENT_SERVICES: "Account/Client Services",
  CONTRIBUTOR: "Contributor",
  ACCOUNTANT: "Accountant",
};

export function isRoleValue(value: string): value is RoleValue {
  return (ROLE_VALUES as readonly string[]).includes(value);
}

/**
 * The name to show for someone's role: a custom role's own name (e.g. "QA Tester"), otherwise the
 * built-in role's label. Use this everywhere a role is displayed, never ROLE_LABELS[r.role] alone, or a
 * custom role shows up as the role it is based on.
 */
export function roleLabel(r: { role: string; customRole?: { name: string } | null }): string {
  return r.customRole?.name ?? ROLE_LABELS[r.role as RoleValue] ?? r.role;
}

// A role picker's option value: a built-in role is its enum value ("LEAD"); a custom role is
// "custom:<id>". Shared by the user forms, the server actions that read them, and the Users filter.
export const CUSTOM_ROLE_PREFIX = "custom:";

export function customRoleOption(id: string) {
  return `${CUSTOM_ROLE_PREFIX}${id}`;
}

export type RoleChoice = { kind: "builtin"; role: RoleValue } | { kind: "custom"; id: string };

export function parseRoleChoice(value: string): RoleChoice | null {
  if (value.startsWith(CUSTOM_ROLE_PREFIX)) {
    const id = value.slice(CUSTOM_ROLE_PREFIX.length);
    return id ? { kind: "custom", id } : null;
  }
  return isRoleValue(value) ? { kind: "builtin", role: value } : null;
}

// Cross-cutting roles, like Admin — not tied to any cluster or pod.
const UNSCOPED_ROLES: readonly string[] = ["ADMIN", "MANAGER", "ACCOUNTANT"];

export function isUnscopedRole(role: string) {
  return UNSCOPED_ROLES.includes(role);
}

// Account/Client Services may be CLUSTER-LESS (PRD v1.26): a "ceiling only" coordinator such
// as a Dependency Tracker — the ACS permission ceiling with NO cluster oversight. The cluster
// stays REQUIRED for Cluster Head, Lead and Contributor.
export function clusterIsOptional(role: string) {
  return isUnscopedRole(role) || role === "ACCOUNT_CLIENT_SERVICES";
}
