"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/permissions";
import { runAction } from "@/lib/run-action";
import { isPermissionKey } from "@/lib/access/catalog";
import { CUSTOM_ROLE_BASES, isEditableRole } from "@/lib/access/roles";
import { ROLE_LABELS, ROLE_VALUES, parseRoleChoice } from "@/lib/user-roles";

// Admin → Roles & Permissions: a role's permissions (built-in or custom), and adding, renaming and
// deleting custom roles. Every action is Admin-only. None of them changes anyone's cluster, pod or pod
// restriction; deleting a custom role moves its people to a role with the SAME base, so their
// team/cluster authority stays exactly as it was.

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user)) throw new Error("Only a Super Admin can manage roles and permissions.");
  return user;
}

/** Real, current catalog keys only (drops anything a tampered form or a removed permission sends), de-duplicated. */
function cleanPermissions(raw: FormDataEntryValue[]): string[] {
  return [...new Set(raw.map(String).filter(isPermissionKey))];
}

function revalidateRoles() {
  revalidatePath("/admin/roles", "layout");
  revalidatePath("/admin/users", "layout");
}

const nameSchema = z
  .string({ message: "Give the role a name." })
  .trim()
  .min(2, "Give the role a name (at least 2 characters).")
  .max(60, "Keep the name under 60 characters.");
const descriptionSchema = z.string().trim().max(200, "Keep the description under 200 characters.").optional();

/** Parse or throw a plain Error carrying the schema's own message (runAction shows a plain Error's message; a ZodError
 * would reach the Admin as a generic failure). */
function parseField<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(result.error.issues[0]?.message ?? "Invalid input.");
  return result.data;
}

/** A custom role's name can't repeat a built-in role's or another custom role's, ignoring case. */
async function assertNameFree(name: string, exceptId?: string) {
  const lower = name.toLowerCase();
  if (ROLE_VALUES.some((r) => ROLE_LABELS[r].toLowerCase() === lower)) {
    throw new Error(`"${name}" is a built-in role. Choose another name.`);
  }
  const clash = await prisma.customRole.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw new Error(`A role named "${name}" already exists.`);
}

/** The Permission Sets a role form switched on, de-duplicated. Every id must still exist: a set deleted while
 * the form was open is reported rather than silently dropped. Run inside the saving transaction. */
async function cleanSetIds(tx: Pick<typeof prisma, "accessRole">, raw: FormDataEntryValue[]): Promise<string[]> {
  const ids = [...new Set(raw.map(String).filter(Boolean))];
  if (ids.length === 0) return ids;
  const found = await tx.accessRole.count({ where: { id: { in: ids } } });
  if (found !== ids.length) {
    throw new Error("One of the Permission Sets you switched on no longer exists. Reload the page and try again.");
  }
  return ids;
}

/**
 * Save one role's account-wide permissions and, when the form includes them (`sets` = "1"), the Permission
 * Sets switched on for it. `role` is a built-in role ("LEAD") or "custom:<id>"; `permissions` and
 * `accessRoleIds` list everything that should be on after the save. Both are replaced in one transaction.
 * Takes effect for everyone with the role from their next page load. Admin is locked and can't be edited.
 */
export async function saveRolePermissions(formData: FormData) {
  return runAction(async () => {
    await requireAdmin();

    const choice = parseRoleChoice(String(formData.get("role") ?? ""));
    if (!choice) throw new Error("Unknown role.");
    const permissions = cleanPermissions(formData.getAll("permissions"));
    const includesSets = formData.get("sets") === "1";

    if (choice.kind === "builtin") {
      if (!isEditableRole(choice.role)) throw new Error("Super Admin and Manager always have every permission and can't be edited.");
      const role = choice.role;
      // The table lock serialises two saves that arrive at once (every built-in role save takes it), so the
      // result is always one complete save, never a mix of both.
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`LOCK TABLE "role_permissions" IN SHARE ROW EXCLUSIVE MODE`;
        await tx.rolePermission.deleteMany({ where: { role } });
        await tx.rolePermission.createMany({ data: permissions.map((permission) => ({ role, permission })) });
        if (includesSets) {
          const setIds = await cleanSetIds(tx, formData.getAll("accessRoleIds"));
          await tx.roleAccessRole.deleteMany({ where: { role, customRoleId: null } });
          await tx.roleAccessRole.createMany({ data: setIds.map((accessRoleId) => ({ role, accessRoleId })) });
        }
      });
    } else {
      const id = choice.id;
      await prisma.$transaction(async (tx) => {
        // Row lock on the role: two saves at once apply one after the other, and a role deleted
        // meanwhile is reported instead of half-saved.
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "custom_roles" WHERE id = ${id} FOR UPDATE`;
        if (locked.length === 0) throw new Error("This role no longer exists.");
        await tx.customRolePermission.deleteMany({ where: { customRoleId: id } });
        await tx.customRolePermission.createMany({ data: permissions.map((permission) => ({ customRoleId: id, permission })) });
        if (includesSets) {
          const setIds = await cleanSetIds(tx, formData.getAll("accessRoleIds"));
          await tx.roleAccessRole.deleteMany({ where: { customRoleId: id } });
          await tx.roleAccessRole.createMany({ data: setIds.map((accessRoleId) => ({ customRoleId: id, accessRoleId })) });
        }
        await tx.customRole.update({ where: { id }, data: { updatedAt: new Date() } });
      });
    }

    revalidateRoles();
    return { ok: true as const };
  });
}

/** Add a custom role: a name, what it is based on, and its starting permissions. Opens the new role. */
export async function createCustomRole(formData: FormData) {
  return runAction(async () => {
    const admin = await requireAdmin();

    const name = parseField(nameSchema, formData.get("name"));
    const description = parseField(descriptionSchema, formData.get("description") || undefined);
    const baseRole = String(formData.get("baseRole") ?? "");
    if (!CUSTOM_ROLE_BASES.some((r) => r === baseRole) || !isEditableRole(baseRole)) {
      throw new Error("Choose the role it is based on.");
    }
    const permissions = cleanPermissions(formData.getAll("permissions"));

    await assertNameFree(name);

    const role = await prisma.$transaction(async (tx) => {
      const setIds = await cleanSetIds(tx, formData.getAll("accessRoleIds"));
      return tx.customRole.create({
        data: {
          name,
          description: description || null,
          baseRole,
          createdById: admin.id,
          permissions: { create: permissions.map((permission) => ({ permission })) },
          setLinks: { create: setIds.map((accessRoleId) => ({ accessRoleId })) },
        },
        select: { id: true },
      });
    });

    revalidateRoles();
    redirect(`/admin/roles/${role.id}?created=1`);
  });
}

/** Rename a custom role or change its description. What it is based on can't change once created. */
export async function updateCustomRoleDetails(formData: FormData) {
  return runAction(async () => {
    await requireAdmin();

    const id = parseField(z.string({ message: "Unknown role." }).min(1, "Unknown role."), formData.get("id"));
    const name = parseField(nameSchema, formData.get("name"));
    const description = parseField(descriptionSchema, formData.get("description") || undefined);

    await assertNameFree(name, id);
    const updated = await prisma.customRole.updateMany({ where: { id }, data: { name, description: description || null } });
    if (updated.count === 0) throw new Error("This role no longer exists.");

    revalidateRoles();
    return { ok: true as const };
  });
}

/**
 * Delete a custom role. Anyone who holds it is first moved to `moveTo`, which must be a role with the
 * same base (the built-in base itself or another custom role based on it), so nobody's cluster, team
 * or authority changes — only which permissions their role gives.
 */
export async function deleteCustomRole(formData: FormData) {
  return runAction(async () => {
    await requireAdmin();

    const id = parseField(z.string({ message: "Unknown role." }).min(1, "Unknown role."), formData.get("id"));
    const role = await prisma.customRole.findUnique({
      where: { id },
      select: { id: true, name: true, baseRole: true, _count: { select: { userRoles: true } } },
    });
    if (!role) throw new Error("This role no longer exists.");

    let moveToCustomId: string | null = null;
    if (role._count.userRoles > 0) {
      const target = parseRoleChoice(String(formData.get("moveTo") ?? ""));
      if (!target) throw new Error(`Choose a role for the people who have ${role.name}.`);
      if (target.kind === "builtin") {
        if (target.role !== role.baseRole) throw new Error(`Move them to ${ROLE_LABELS[role.baseRole]} or another role based on it.`);
      } else {
        if (target.id === id) throw new Error("Choose a different role.");
        const other = await prisma.customRole.findUnique({ where: { id: target.id }, select: { baseRole: true } });
        if (!other) throw new Error("The role you chose no longer exists. Reload the page.");
        if (other.baseRole !== role.baseRole) {
          throw new Error(`Move them to ${ROLE_LABELS[role.baseRole]} or another role based on it.`);
        }
        moveToCustomId = target.id;
      }
    }

    await prisma.$transaction(async (tx) => {
      // Lock the role first, so nobody can be given it between the move and the delete.
      await tx.$queryRaw`SELECT id FROM "custom_roles" WHERE id = ${id} FOR UPDATE`;
      await tx.userRole.updateMany({ where: { customRoleId: id }, data: { customRoleId: moveToCustomId } });
      await tx.customRole.delete({ where: { id } });
    });

    revalidateRoles();
    redirect("/admin/roles?deleted=1");
  });
}
