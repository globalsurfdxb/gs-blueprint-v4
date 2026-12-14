import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { resolvePermissions } from "@/lib/access/roles";
import type { Prisma } from "@/generated/prisma/client";

export async function verifyCredentials(email: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.isActive) return null;

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) return null;

  return user;
}

/** What a user is loaded with to run permission checks on them (roles with their cluster, pod and pod restriction,
 * and Permission Sets). */
const ACCESS_INCLUDE = {
  roles: { include: { cluster: true, pod: true, restrictedPods: { select: { podId: true } } } },
  accessRoleGrants: { include: { accessRole: { include: { permissions: { select: { permission: true } } } } } },
} satisfies Prisma.UserInclude;
type AccessUserRow = Prisma.UserGetPayload<{ include: typeof ACCESS_INCLUDE }>;

function toAccessUser(user: AccessUserRow, rolePermissionRows: { role: string; permission: string }[]) {
  // Flat, account-level permissions: what the user's base role grants (Admin → Roles & Permissions)
  // plus every assigned Permission Set, with any stale key dropped. Admin needs none — isAdmin passes
  // every check on its own.
  const grantedPermissions = resolvePermissions(
    user.roles,
    rolePermissionRows,
    user.accessRoleGrants.flatMap((g) => g.accessRole.permissions.map((p) => p.permission)),
  );

  // Empty restrictedPodIds means full-cluster access — the default for an unrestricted
  // Cluster Head (and meaningless for every other role, which is never pod-restricted).
  return {
    ...user,
    roles: user.roles.map((r) => ({ ...r, restrictedPodIds: r.restrictedPods.map((rp) => rp.podId) })),
    grantedPermissions,
  };
}

// Cached per-request: cheap to call from multiple server components/route handlers.
export const getCurrentUser = cache(async () => {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const session = await verifySessionToken(token);
  if (!session) return null;

  // The role → permission table is tiny (at most one row per role per catalog permission), so it is
  // read whole, in parallel with the user, rather than after it.
  const [user, rolePermissionRows] = await Promise.all([
    prisma.user.findUnique({ where: { id: session.userId }, include: ACCESS_INCLUDE }),
    prisma.rolePermission.findMany({ select: { role: true, permission: true } }),
  ]);
  if (!user || !user.isActive) return null;
  return toAccessUser(user, rolePermissionRows);
});

export type CurrentUser = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

/**
 * Other people, loaded exactly as getCurrentUser loads the signed-in one, so the same permission checks can be run
 * on them (e.g. "could this person open this task?" before they can be @mentioned on it). Active users only. Never
 * send these objects to the browser: they carry the full user row.
 */
export async function loadUsersForAccessChecks(where: Prisma.UserWhereInput): Promise<CurrentUser[]> {
  const [users, rolePermissionRows] = await Promise.all([
    prisma.user.findMany({ where: { AND: [where, { isActive: true }] }, include: ACCESS_INCLUDE }),
    prisma.rolePermission.findMany({ select: { role: true, permission: true } }),
  ]);
  return users.map((u) => toAccessUser(u, rolePermissionRows));
}
