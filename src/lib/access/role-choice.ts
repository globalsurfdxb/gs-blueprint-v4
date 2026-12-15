import "server-only";
import { prisma } from "@/lib/prisma";
import { ROLE_LABELS, parseRoleChoice, type RoleValue } from "@/lib/user-roles";

export type ResolvedRole = {
  /** What UserRole.role is set to: the built-in role, or the custom role's base. Drives every cluster/pod rule. */
  role: RoleValue;
  /** Set for a custom role, null for a built-in one. */
  customRoleId: string | null;
  label: string;
};

/**
 * Turn a role picker's value ("LEAD" or "custom:<id>") into what a UserRole row stores. Throws a
 * user-facing error for an unknown value or a custom role deleted since the form was loaded.
 */
export async function resolveRoleChoice(value: unknown): Promise<ResolvedRole> {
  const choice = parseRoleChoice(typeof value === "string" ? value : "");
  if (!choice) throw new Error("Choose a role.");
  if (choice.kind === "builtin") return { role: choice.role, customRoleId: null, label: ROLE_LABELS[choice.role] };

  const custom = await prisma.customRole.findUnique({
    where: { id: choice.id },
    select: { id: true, name: true, baseRole: true },
  });
  if (!custom) throw new Error("That role no longer exists. Reload the page and choose another.");
  return { role: custom.baseRole, customRoleId: custom.id, label: custom.name };
}
