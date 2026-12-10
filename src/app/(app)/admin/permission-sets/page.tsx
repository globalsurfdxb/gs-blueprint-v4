import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/page-header";
import { permissionsByGroup } from "@/lib/access/catalog";
import { AccessRolesAdmin } from "./access-roles-admin";

/**
 * Access Roles (admin-managed permission sets): create a named role, tick the permissions it
 * grants, then assign it to users (on each user's Admin → Users page). Grants are purely additive
 * over the base roles — assigning a role only ever widens access, never removes any.
 */
export default async function AccessRolesPage() {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) redirect("/");

  const roles = await prisma.accessRole.findMany({
    orderBy: { name: "asc" },
    include: {
      permissions: { select: { permission: true } },
      _count: { select: { grants: true } },
    },
  });

  const data = roles.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    permissions: r.permissions.map((p) => p.permission),
    userCount: r._count.grants,
  }));

  return (
    <div className="page-md">
      <PageHeader
        title="Permission Sets"
        description={
          <>
            Create a permission set, tick the permissions it grants, then assign it to people on their{" "}
            <strong>Users</strong> page. A permission set only ever adds access on top of someone&apos;s base role — it
            never takes any away. Only the permissions listed here can be granted this way; scoped authority (Cluster
            Head, Lead, pod restrictions) is managed with the base role.
          </>
        }
      />
      <AccessRolesAdmin roles={data} catalog={permissionsByGroup()} />
    </div>
  );
}
