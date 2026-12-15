import "server-only";
import { prisma } from "@/lib/prisma";
import type { RoleSetLink } from "@/lib/access/roles";

/**
 * What every role grants, read whole: the built-in roles' permissions (role_permissions) and the
 * Permission Sets switched on for each role (role_access_roles). Both tables are tiny — at most one row
 * per role per permission / per set — so they are read in full rather than per user.
 */
export async function loadRoleGrants(): Promise<{
  rolePermissionRows: { role: string; permission: string }[];
  roleSetLinks: RoleSetLink[];
}> {
  const [rolePermissionRows, links] = await Promise.all([
    prisma.rolePermission.findMany({ select: { role: true, permission: true } }),
    prisma.roleAccessRole.findMany({
      select: {
        role: true,
        customRoleId: true,
        accessRoleId: true,
        accessRole: { select: { name: true, permissions: { select: { permission: true } } } },
      },
    }),
  ]);
  return {
    rolePermissionRows,
    roleSetLinks: links.map((l) => ({
      role: l.role,
      customRoleId: l.customRoleId,
      accessRoleId: l.accessRoleId,
      name: l.accessRole.name,
      permissions: l.accessRole.permissions.map((p) => p.permission),
    })),
  };
}
