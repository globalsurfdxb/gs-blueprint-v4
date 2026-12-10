import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { isPermissionKey } from "@/lib/access/catalog";

export async function verifyCredentials(email: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.isActive) return null;

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) return null;

  return user;
}

// Cached per-request: cheap to call from multiple server components/route handlers.
export const getCurrentUser = cache(async () => {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const session = await verifySessionToken(token);
  if (!session) return null;

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    include: {
      roles: { include: { cluster: true, pod: true, restrictedPods: { select: { podId: true } } } },
      accessRoleGrants: { include: { accessRole: { include: { permissions: { select: { permission: true } } } } } },
    },
  });
  if (!user || !user.isActive) return null;

  // Flat, account-level permissions granted via assigned Access Roles — the union across every
  // assigned role, with any stale key (one removed from the catalog) dropped. Additive only.
  const grantedPermissions = [
    ...new Set(
      user.accessRoleGrants
        .flatMap((g) => g.accessRole.permissions.map((p) => p.permission))
        .filter(isPermissionKey),
    ),
  ];

  // Empty restrictedPodIds means full-cluster access — the default for an unrestricted
  // Cluster Head (and meaningless for every other role, which is never pod-restricted).
  return {
    ...user,
    roles: user.roles.map((r) => ({ ...r, restrictedPodIds: r.restrictedPods.map((rp) => rp.podId) })),
    grantedPermissions,
  };
});

export type CurrentUser = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;
