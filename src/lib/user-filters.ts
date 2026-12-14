// Search + filters for Admin → Users & Roles, shared by the page and its Excel export so the export
// always contains exactly the users the page is showing.

import type { Prisma } from "@/generated/prisma/client";
import { ROLE_VALUES, type RoleValue } from "@/lib/user-roles";

export type UserFilters = {
  /** Free text, matched against name and email (case-insensitive). */
  q: string;
  role: RoleValue | "";
  /** A cluster id, "none" (roles with no cluster: Admin, Accountant, Dependency Tracker coordinator), or "". */
  cluster: string;
  /** A pod id (a Lead's or Contributor's team), or "". */
  pod: string;
  location: "DUBAI" | "INDIA" | "";
  status: "active" | "inactive" | "";
  /** A Permission Set id, "none" (holds no set), or "". */
  set: string;
};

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
    role: (ROLE_VALUES as readonly string[]).includes(role) ? (role as RoleValue) : "",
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

/** The Prisma where-clause for these filters. Every user holds exactly one role, so the role,
 * cluster and pod conditions all apply to that same role row. */
export function userFilterWhere(f: UserFilters): Prisma.UserWhereInput {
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
  if (f.role) roleRow.role = f.role;
  if (f.cluster === "none") roleRow.clusterId = null;
  else if (f.cluster) roleRow.clusterId = f.cluster;
  if (f.pod) roleRow.podId = f.pod;
  if (Object.keys(roleRow).length > 0) and.push({ roles: { some: roleRow } });

  if (f.location) and.push({ location: f.location });
  if (f.status) and.push({ isActive: f.status === "active" });

  if (f.set === "none") and.push({ accessRoleGrants: { none: {} } });
  else if (f.set) and.push({ accessRoleGrants: { some: { accessRoleId: f.set } } });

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
