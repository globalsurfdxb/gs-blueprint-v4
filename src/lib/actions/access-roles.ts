"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/permissions";
import { runAction } from "@/lib/run-action";
import { isPermissionKey } from "@/lib/access/catalog";

// Admin → Roles & Permissions → Permission Sets: the admin-managed Access Roles, named bundles of permissions that
// are switched on per role (lib/actions/roles.ts saves which sets a role has). Every action here is Admin-only and
// only edits the sets themselves — it never changes a user's role or any cluster/pod scoping.

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user)) throw new Error("Only a Super Admin can manage roles and permissions.");
  return user;
}

/** Keep only real, current catalog keys (drops anything a tampered form or a removed permission
 * sends) and de-duplicate. */
function cleanPermissions(raw: string[]): string[] {
  return [...new Set(raw.filter(isPermissionKey))];
}

const nameSchema = z
  .string({ message: "Give the permission set a name." })
  .trim()
  .min(2, "Give the permission set a name (at least 2 characters).")
  .max(60, "Keep the name under 60 characters.");
const descSchema = z.string().trim().max(200, "Keep the description under 200 characters.").optional();

/** Parse or throw a plain Error with the schema's message, so the Admin sees it (a ZodError shows as a generic failure). */
function parseField<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(result.error.issues[0]?.message ?? "Invalid input.");
  return result.data;
}

/** Create a new Access Role with its initial permission set. */
export async function createAccessRole(formData: FormData) {
  return runAction(async () => {
    const user = await requireAdmin();

    const name = parseField(nameSchema, formData.get("name"));
    const description = parseField(descSchema, formData.get("description") || undefined);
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

    revalidatePath("/admin/roles", "layout");
    return { ok: true as const, id: role.id };
  });
}

/** Rename / re-describe an Access Role and replace its permission set wholesale. */
export async function updateAccessRole(formData: FormData) {
  return runAction(async () => {
    await requireAdmin();

    const id = z.string().min(1).parse(formData.get("id"));
    const name = parseField(nameSchema, formData.get("name"));
    const description = parseField(descSchema, formData.get("description") || undefined);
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

    revalidatePath("/admin/roles", "layout");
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
    revalidatePath("/admin/roles", "layout");
    return { ok: true as const };
  });
}
