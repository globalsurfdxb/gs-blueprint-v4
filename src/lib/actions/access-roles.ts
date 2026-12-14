"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { runAction } from "@/lib/run-action";
import { isPermissionKey } from "@/lib/access/catalog";
import { isEditableRole } from "@/lib/access/roles";

// Admin → Roles & Permissions: the permissions each base role grants (role_permissions) and the
// admin-managed Access Roles (Permission Sets). Every action here is Admin-only and only ever touches
// role_permissions and the three access_* tables — it never changes a user's base UserRole or any
// cluster/pod scoping.

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) throw new Error("Only an Admin can manage roles and permissions.");
  return user;
}

/** Keep only real, current catalog keys (drops anything a tampered form or a removed permission
 * sends) and de-duplicate. */
function cleanPermissions(raw: string[]): string[] {
  return [...new Set(raw.filter(isPermissionKey))];
}

const nameSchema = z.string().trim().min(2, "Give the role a name (at least 2 characters).").max(60);
const descSchema = z.string().trim().max(200).optional();

/**
 * Replace the account-wide permissions of one or more base roles (Admin → Roles & Permissions).
 * The form names each changed role in `role` and sends its permissions as `perm:<ROLE>`; roles not
 * named are left exactly as they are, so two Admins editing different roles don't undo each other.
 * Admin is locked and can't be edited. Takes effect for everyone holding the role from their next
 * page load. All named roles are saved in one transaction; the table lock serialises two saves that
 * arrive at once, so the result is always one complete save, never a mix of both.
 */
export async function updateRolePermissions(formData: FormData) {
  return runAction(async () => {
    await requireAdmin();

    const named = [...new Set(formData.getAll("role").map(String))];
    if (named.length === 0) throw new Error("There are no changes to save.");
    if (named.includes("ADMIN")) throw new Error("Admin always has every permission and can't be edited.");
    const roles = named.filter(isEditableRole);
    if (roles.length !== named.length) throw new Error("Unknown role.");

    const rows = roles.flatMap((role) =>
      cleanPermissions(formData.getAll(`perm:${role}`).map(String)).map((permission) => ({ role, permission })),
    );

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE "role_permissions" IN SHARE ROW EXCLUSIVE MODE`;
      await tx.rolePermission.deleteMany({ where: { role: { in: roles } } });
      await tx.rolePermission.createMany({ data: rows });
    });

    revalidatePath("/admin/permission-sets");
    return { ok: true as const };
  });
}

/** Create a new Access Role with its initial permission set. */
export async function createAccessRole(formData: FormData) {
  return runAction(async () => {
    const user = await requireAdmin();

    const name = nameSchema.parse(formData.get("name"));
    const description = descSchema.parse(formData.get("description") || undefined);
    const permissions = cleanPermissions(formData.getAll("permissions").map(String));

    const existing = await prisma.accessRole.findUnique({ where: { name }, select: { id: true } });
    if (existing) throw new Error(`A permission set named "${name}" already exists.`);

    const role = await prisma.accessRole.create({
      data: {
        name,
        description: description || null,
        createdById: user.id,
        permissions: { create: permissions.map((permission) => ({ permission })) },
      },
      select: { id: true },
    });

    revalidatePath("/admin/permission-sets");
    return { ok: true as const, id: role.id };
  });
}

/** Rename / re-describe an Access Role and replace its permission set wholesale. */
export async function updateAccessRole(formData: FormData) {
  return runAction(async () => {
    await requireAdmin();

    const id = z.string().min(1).parse(formData.get("id"));
    const name = nameSchema.parse(formData.get("name"));
    const description = descSchema.parse(formData.get("description") || undefined);
    const permissions = cleanPermissions(formData.getAll("permissions").map(String));

    const clash = await prisma.accessRole.findUnique({ where: { name }, select: { id: true } });
    if (clash && clash.id !== id) throw new Error(`Another permission set is already named "${name}".`);

    // Replace the permission set in one transaction: clear, then re-add the chosen keys.
    await prisma.$transaction([
      prisma.accessRole.update({ where: { id }, data: { name, description: description || null } }),
      prisma.accessRolePermission.deleteMany({ where: { accessRoleId: id } }),
      prisma.accessRolePermission.createMany({
        data: permissions.map((permission) => ({ accessRoleId: id, permission })),
      }),
    ]);

    revalidatePath("/admin/permission-sets");
    return { ok: true as const };
  });
}

/** Delete an Access Role. Its permissions and every user assignment cascade away; no base role or
 * per-user flag is touched, so affected users simply lose the permissions this role granted. */
export async function deleteAccessRole(formData: FormData) {
  return runAction(async () => {
    await requireAdmin();
    const id = z.string().min(1).parse(formData.get("id"));
    await prisma.accessRole.delete({ where: { id } });
    revalidatePath("/admin/permission-sets");
    return { ok: true as const };
  });
}

/** Assign an Access Role to a user (idempotent — assigning twice is a no-op). */
export async function assignAccessRole(formData: FormData) {
  return runAction(async () => {
    await requireAdmin();
    const userId = z.string().min(1).parse(formData.get("userId"));
    const accessRoleId = z.string().min(1).parse(formData.get("accessRoleId"));

    await prisma.userAccessRole.upsert({
      where: { userId_accessRoleId: { userId, accessRoleId } },
      create: { userId, accessRoleId },
      update: {},
    });

    revalidatePath(`/admin/users/${userId}`);
    revalidatePath("/admin/permission-sets");
    return { ok: true as const };
  });
}

/** Remove an Access Role from a user. */
export async function unassignAccessRole(formData: FormData) {
  return runAction(async () => {
    await requireAdmin();
    const userId = z.string().min(1).parse(formData.get("userId"));
    const accessRoleId = z.string().min(1).parse(formData.get("accessRoleId"));

    await prisma.userAccessRole.deleteMany({ where: { userId, accessRoleId } });

    revalidatePath(`/admin/users/${userId}`);
    revalidatePath("/admin/permission-sets");
    return { ok: true as const };
  });
}
