// Search + filters for Admin → Users & Roles, shared by the page and its Excel export so the export
// always contains exactly the users the page is showing.

import type { Prisma, RoleName } from "@/generated/prisma/client";
import { parseRoleChoice } from "@/lib/user-roles";

export type UserFilters = {
  /** Free text, matched against name and email (case-insensitive). */
  q: string;
  /** A built-in role ("LEAD": only people on the built-in role itself), "custom:<id>" for a custom role, or "". */
  role: string;
  /** A cluster id, "none" (roles with no cluster: Admin, Accountant, Dependency Tracker coordinator), or "". */
  cluster: string;
  /** A pod id (a Lead's or Contributor's team), or "". */
  pod: string;
  location: "DUBAI" | "INDIA" | "";
  status: "active" | "inactive" | "";
  /** A Permission Set id, "none" (holds no set), or "". Counts sets given directly and sets switched on for
   * the user's role. */
  set: string;
};

/** Which roles each Permission Set is switched on for (role_access_roles rows). */
export type SetRoleLinks = { role: string | null; customRoleId: string | null; accessRoleId: string }[];

export const USER_FILTER_KEYS = ["q", "role", "cluster", "pod", "location", "status", "set"] as const;

type Params = Record<string, string | string[] | undefined> | URLSearchParams;

function read(params: Params, key: string): string {
  const v = params instanceof URLSearchParams ? params.get(key) : params[key];
  return (Array.isArray(v) ? v[0] : v ?? "").trim();
}

/** Parse filters from the URL. Anything unrecognised is ignored rather than erroring. */
export function parseUserFilters(params: Params): UserFilters {
  const role = read(params, "role");
  const location = read(params, "location");
  const status = read(params, "status");
  return {
    q: read(params, "q").slice(0, 100),
    role: parseRoleChoice(role) ? role : "",
    cluster: read(params, "cluster"),
    pod: read(params, "pod"),
    location: location === "DUBAI" || location === "INDIA" ? location : "",
    status: status === "active" || status === "inactive" ? status : "",
    set: read(params, "set"),
  };
}

export function hasUserFilters(f: UserFilters) {
  return USER_FILTER_KEYS.some((k) => f[k] !== "");
}

/**
 * People whose role brings one of these set links: a built-in role's sets reach only people on the built-in
 * role itself, a custom role's its own holders. Like the role's permissions (roleTakesPermissions), they skip
 * Admin and a cluster-less Account/Client Services coordinator. Null when no role has any of the links.
 */
function viaRoleWhere(links: SetRoleLinks): Prisma.UserWhereInput | null {
  const builtins = [...new Set(links.flatMap((l) => (l.customRoleId === null && l.role ? [l.role as RoleName] : [])))];
  const customIds = [...new Set(links.flatMap((l) => (l.customRoleId ? [l.customRoleId] : [])))];
  const or: Prisma.UserRoleWhereInput[] = [];
  if (builtins.length > 0) or.push({ customRoleId: null, role: { in: builtins } });
  if (customIds.length > 0) or.push({ customRoleId: { in: customIds } });
  if (or.length === 0) return null;
  return {
    roles: {
      some: {
        OR: or,
        NOT: [{ role: "ADMIN" }, { role: "ACCOUNT_CLIENT_SERVICES", clusterId: null }],
      },
    },
  };
}

/** The Prisma where-clause for these filters. Every user holds exactly one role, so the role,
 * cluster and pod conditions all apply to that same role row. `roleSetLinks` lets the set filter count
 * sets that come with a role. */
export function userFilterWhere(f: UserFilters, roleSetLinks: SetRoleLinks = []): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [];

  if (f.q) {
    // Prisma hands `contains` to Postgres ILIKE without escaping, so "%" or "_" would act as wildcards
    // and match everyone. Escape them (and the escape character itself) so the search is literal.
    const q = f.q.replace(/[\\%_]/g, "\\$&");
    and.push({
      OR: [{ name: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }],
    });
  }

  const roleRow: Prisma.UserRoleWhereInput = {};
  const role = parseRoleChoice(f.role);
  if (role?.kind === "builtin") {
    roleRow.role = role.role;
    roleRow.customRoleId = null;
  } else if (role?.kind === "custom") {
    roleRow.customRoleId = role.id;
  }
  if (f.cluster === "none") roleRow.clusterId = null;
  else if (f.cluster) roleRow.clusterId = f.cluster;
  if (f.pod) roleRow.podId = f.pod;
  if (Object.keys(roleRow).length > 0) and.push({ roles: { some: roleRow } });

  if (f.location) and.push({ location: f.location });
  if (f.status) and.push({ isActive: f.status === "active" });

  if (f.set === "none") {
    and.push({ accessRoleGrants: { none: {} } });
    const via = viaRoleWhere(roleSetLinks);
    if (via) and.push({ NOT: via });
  } else if (f.set) {
    const direct: Prisma.UserWhereInput = { accessRoleGrants: { some: { accessRoleId: f.set } } };
    const via = viaRoleWhere(roleSetLinks.filter((l) => l.accessRoleId === f.set));
    and.push(via ? { OR: [direct, via] } : direct);
  }

  return and.length > 0 ? { AND: and } : {};
}

/** Query string for these filters (empty values left out), plus any extra params such as page. */
export function userFilterQuery(f: UserFilters, extra: Record<string, string> = {}) {
  const p = new URLSearchParams();
  for (const k of USER_FILTER_KEYS) if (f[k]) p.set(k, f[k]);
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
}
