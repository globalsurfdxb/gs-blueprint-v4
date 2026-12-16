import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/page-header";
import { permissionsByGroup } from "@/lib/access/catalog";
import { ROLE_LABELS } from "@/lib/user-roles";
import { AccessRolesAdmin } from "./access-roles-admin";

/** Admin → Roles & Permissions → Permission Sets: named bundles of permissions, switched on per role. */
export default async function PermissionSetsPage() {
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user)) redirect("/");

  const sets = await prisma.accessRole.findMany({
    orderBy: { name: "asc" },
    include: {
      permissions: { select: { permission: true } },
      roleLinks: { select: { role: true, customRole: { select: { name: true } } } },
    },
  });

  return (
    <div className="page-lg">
      <PageHeader
        eyebrow={
          <Link href="/admin/roles" className="hover:underline">
            Roles &amp; Permissions
          </Link>
        }
        title="Permission Sets"
        description="Named bundles of permissions that only ever add access."
      />
      <div className="mt-6">
        <AccessRolesAdmin
          roles={sets.map((r) => ({
            id: r.id,
            name: r.name,
            description: r.description,
            permissions: r.permissions.map((p) => p.permission),
            roleNames: r.roleLinks
              .map((l) => l.customRole?.name ?? (l.role ? ROLE_LABELS[l.role] : ""))
              .filter(Boolean)
              .sort((a, b) => a.localeCompare(b)),
          }))}
          catalog={permissionsByGroup()}
        />
      </div>
    </div>
  );
}
