"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { runAction } from "@/lib/run-action";
import { isPermissionKey } from "@/lib/access/catalog";

// Admin-managed Access Roles (permission sets). Every action here is Admin-only, and only ever
// touches the three access_* tables — it never changes a base UserRole or any cluster/pod scoping.

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) throw new Error("Only an Admin can manage Permission Sets.");
  return user;
}

/** Keep only real, current catalog keys (drops anything a tampered form or a removed permission
 * sends) and de-duplicate. */
function cleanPermissions(raw: string[]): string[] {
  return [...new Set(raw.filter(isPermissionKey))];
}

const nameSchema = z.string().trim().min(2, "Give the role a name (at least 2 characters).").max(60);
const descSchema = z.string().trim().max(200).optional();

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
