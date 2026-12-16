import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/page-header";
import { PERMISSION_CATALOG, labelsFor, permissionsByGroup } from "@/lib/access/catalog";
import { CUSTOM_ROLE_BASES, ROLE_SCOPE, ROLE_SUMMARY, isEditableRole, roleFromSlug } from "@/lib/access/roles";
import { ROLE_LABELS } from "@/lib/user-roles";
import { NewRoleForm, type BaseOption } from "./new-role-form";

/** Admin → Roles & Permissions → Add role. `?from=<slug or id>` starts from an existing role (Duplicate). */
export default async function NewRolePage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user)) redirect("/");
  const { from } = await searchParams;

  const [rolePermissionRows, builtinSetLinks, allSets, source] = await Promise.all([
    prisma.rolePermission.findMany({ select: { role: true, permission: true } }),
    prisma.roleAccessRole.findMany({ where: { customRoleId: null }, select: { role: true, accessRoleId: true } }),
    prisma.accessRole.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, description: true, permissions: { select: { permission: true } } },
    }),
    from && !roleFromSlug(from)
      ? prisma.customRole.findUnique({
          where: { id: from },
          select: {
            name: true,
            description: true,
            baseRole: true,
            permissions: { select: { permission: true } },
            setLinks: { select: { accessRoleId: true } },
          },
        })
      : Promise.resolve(null),
  ]);

  const catalogOrder = PERMISSION_CATALOG.map((p) => p.key as string);
  const inCatalogOrder = (keys: string[]) => catalogOrder.filter((k) => keys.includes(k));

  const bases: BaseOption[] = CUSTOM_ROLE_BASES.map((role) => ({
    role,
    label: ROLE_LABELS[role],
    summary: ROLE_SUMMARY[role],
    scope: ROLE_SCOPE[role],
    permissions: inCatalogOrder(rolePermissionRows.filter((r) => r.role === role).map((r) => r.permission)),
    setIds: builtinSetLinks.filter((l) => l.role === role).map((l) => l.accessRoleId),
  }));
  const sets = allSets.map((set) => {
    const keys = inCatalogOrder(set.permissions.map((p) => p.permission));
    return { id: set.id, name: set.name, description: set.description, permissions: keys, permissionLabels: labelsFor(keys) };
  });

  // Duplicate: a built-in role starts the form from that role; a custom role also copies its name, permissions and sets.
  const fromBuiltin = from ? roleFromSlug(from) : null;
  const initial = source
    ? {
        name: `${source.name} (copy)`.slice(0, 60),
        description: source.description ?? "",
        baseRole: source.baseRole,
        permissions: inCatalogOrder(source.permissions.map((p) => p.permission)),
        setIds: source.setLinks.map((l) => l.accessRoleId),
      }
    : {
        name: "",
        description: "",
        baseRole: fromBuiltin && isEditableRole(fromBuiltin) ? fromBuiltin : "CONTRIBUTOR",
        permissions: null,
        setIds: null,
      };

  return (
    <div className="page-md">
      <PageHeader
        eyebrow={
          <Link href="/admin/roles" className="hover:underline">
            Roles &amp; Permissions
          </Link>
        }
        title="Add role"
        description="A new role starts from a built-in role: it works the same way in its own cluster or team, with its own name and permissions."
      />
      <div className="mt-6">
        <NewRoleForm catalog={permissionsByGroup()} bases={bases} sets={sets} initial={initial} />
      </div>
    </div>
  );
}
