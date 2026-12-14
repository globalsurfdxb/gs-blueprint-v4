import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/page-header";
import { PERMISSION_CATALOG, permissionsByGroup } from "@/lib/access/catalog";
import { DEFAULT_ROLE_PERMISSIONS, ROLE_AUTHORITY, isEditableRole } from "@/lib/access/roles";
import { ROLE_LABELS, ROLE_VALUES } from "@/lib/user-roles";
import { AccessRolesAdmin } from "./access-roles-admin";
import { RolesMatrix, type RoleColumn } from "./roles-matrix";

/**
 * Admin → Roles & Permissions, in two tabs:
 *  - Roles: a roles × permissions grid. Each role's account-wide permissions are editable
 *    (role_permissions); Admin is locked to every permission. Team/cluster authority is listed
 *    underneath, read-only.
 *  - Permission Sets (Access Roles): named bundles assigned to individuals on top of their role.
 */
export default async function RolesAndPermissionsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) redirect("/");
  const tab = (await searchParams).tab === "sets" ? "sets" : "roles";

  const [sets, rolePermissionRows, roleCounts, coordinatorCount] = await Promise.all([
    prisma.accessRole.findMany({
      orderBy: { name: "asc" },
      include: {
        permissions: { select: { permission: true } },
        _count: { select: { grants: true } },
      },
    }),
    prisma.rolePermission.findMany({ select: { role: true, permission: true } }),
    prisma.userRole.groupBy({ by: ["role"], where: { user: { isActive: true } }, _count: { _all: true } }),
    prisma.userRole.count({ where: { role: "ACCOUNT_CLIENT_SERVICES", clusterId: null, user: { isActive: true } } }),
  ]);

  const catalog = permissionsByGroup();
  const catalogOrder = PERMISSION_CATALOG.map((p) => p.key as string);
  const inCatalogOrder = (keys: string[]) => catalogOrder.filter((k) => keys.includes(k));

  const roles: RoleColumn[] = ROLE_VALUES.map((role) => {
    const count = roleCounts.find((c) => c.role === role)?._count._all ?? 0;
    return {
      role,
      label: ROLE_LABELS[role],
      locked: !isEditableRole(role),
      // A cluster-less Account/Client Services user takes none of the role's permissions.
      affectedUsers: role === "ACCOUNT_CLIENT_SERVICES" ? count - coordinatorCount : count,
      saved: inCatalogOrder(rolePermissionRows.filter((r) => r.role === role).map((r) => r.permission)),
      defaults: isEditableRole(role) ? inCatalogOrder(DEFAULT_ROLE_PERMISSIONS[role]) : [],
    };
  });

  const tabs = [
    { key: "roles", label: "Roles", href: "/admin/permission-sets", count: ROLE_VALUES.length },
    { key: "sets", label: "Permission Sets", href: "/admin/permission-sets?tab=sets", count: sets.length },
  ];

  return (
    <div className="page-lg">
      <PageHeader
        title="Roles & Permissions"
        description="Choose what each role can do. For an individual who needs more than their role gives, assign a Permission Set."
      />

      <nav
        aria-label="Roles and permissions sections"
        className="mt-6 flex gap-1 overflow-x-auto rounded-xl border border-gs-gray/10 bg-white px-2 shadow-sm"
      >
        {tabs.map((t) => {
          const active = t.key === tab;
          return (
            <Link
              key={t.key}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-12 shrink-0 items-center gap-2 border-b-2 px-4 text-sm font-medium transition-colors ${
                active ? "border-gs-red text-gs-black" : "border-transparent text-gs-gray hover:text-gs-black"
              }`}
            >
              {t.label}
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
                  active ? "bg-gs-red/10 text-gs-red" : "bg-white text-gs-gray shadow-sm"
                }`}
              >
                {t.count}
              </span>
            </Link>
          );
        })}
      </nav>

      {tab === "roles" ? (
        <div className="mt-5 flex flex-col gap-8">
          <section aria-label="Account-wide permissions per role" className="flex flex-col gap-3">
            <RolesMatrix roles={roles} catalog={catalog} />
            <ul className="space-y-1 text-xs text-gs-gray">
              <li>Admin always has every permission. This can&apos;t be changed, so an Admin can never be locked out.</li>
              {coordinatorCount > 0 && (
                <li>
                  Account/Client Services permissions apply only to users with a cluster. {coordinatorCount}{" "}
                  {coordinatorCount === 1 ? "user has" : "users have"} no cluster (Dependency Tracker{" "}
                  {coordinatorCount === 1 ? "coordinator" : "coordinators"}) and{" "}
                  {coordinatorCount === 1 ? "gets" : "get"} none of them.
                </li>
              )}
            </ul>
          </section>

          <section aria-labelledby="authority-heading">
            <h2 id="authority-heading" className="text-sm font-semibold text-gs-black">
              What each role covers in its own cluster or team
            </h2>
            <p className="mt-1 text-xs text-gs-gray">
              Fixed for each role and shown for reference. It follows the cluster, team or pod chosen on the
              person&apos;s user page.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {ROLE_VALUES.map((role) => (
                <div key={role} className="rounded-xl border border-gs-gray/15 bg-white p-4 shadow-sm">
                  <h3 className="text-sm font-semibold text-gs-black">{ROLE_LABELS[role]}</h3>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-gs-gray">
                    {ROLE_AUTHORITY[role].map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="mt-5">
          <AccessRolesAdmin
            roles={sets.map((r) => ({
              id: r.id,
              name: r.name,
              description: r.description,
              permissions: r.permissions.map((p) => p.permission),
              userCount: r._count.grants,
            }))}
            catalog={catalog}
          />
        </div>
      )}
    </div>
  );
}
