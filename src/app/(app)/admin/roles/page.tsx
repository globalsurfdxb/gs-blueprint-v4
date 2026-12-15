import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/page-header";
import { PERMISSION_CATALOG, isPermissionKey } from "@/lib/access/catalog";
import { DEFAULT_ROLE_PERMISSIONS, ROLE_SUMMARY, isEditableRole, roleSlug } from "@/lib/access/roles";
import { ROLE_LABELS, ROLE_VALUES, customRoleOption } from "@/lib/user-roles";

type Row = {
  href: string;
  usersHref: string;
  name: string;
  summary: string;
  /** "Built-in", or the role a custom role is based on. */
  basedOn: string | null;
  people: number;
  /** null = every permission (Admin). */
  permissionCount: number | null;
  changed: boolean;
  /** Permission Sets switched on for the role. */
  setNames: string[];
};

const TOTAL_PERMISSIONS = PERMISSION_CATALOG.length;
const ROW_GRID = "sm:grid sm:grid-cols-[minmax(0,1fr)_9rem_6rem_12rem_1.25rem] sm:items-center sm:gap-4";

function Chevron() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className="hidden h-4 w-4 text-gs-gray/60 sm:block">
      <path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" d="m8 5 5 5-5 5" />
    </svg>
  );
}

function RoleList({ rows, empty }: { rows: Row[]; empty?: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border border-gs-gray/15 bg-white shadow-sm">
      <div
        className={`hidden border-b border-gs-gray/10 bg-gs-light/60 px-5 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-gs-gray ${ROW_GRID}`}
      >
        <span>Role</span>
        <span>Type</span>
        <span className="text-right">People</span>
        <span>Permissions</span>
        <span />
      </div>
      {rows.length === 0 ? (
        <div className="px-5 py-8 text-center text-sm text-gs-gray">{empty}</div>
      ) : (
        <ul className="divide-y divide-gs-gray/10">
          {rows.map((r) => (
            <li key={r.href} className="relative transition-colors hover:bg-gs-light/40">
              <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-3.5 ${ROW_GRID}`}>
                <div className="w-full min-w-0 sm:w-auto">
                  {/* The name's link covers the whole row (after:inset-0), so anywhere on the row opens the role. */}
                  <Link
                    href={r.href}
                    className="text-sm font-semibold text-gs-black after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-gs-red/40"
                  >
                    {r.name}
                  </Link>
                  <p className="mt-0.5 line-clamp-1 text-xs text-gs-gray">{r.summary}</p>
                </div>
                <div>
                  {r.basedOn ? (
                    <span className="inline-flex rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800">
                      Based on {r.basedOn}
                    </span>
                  ) : (
                    <span className="inline-flex rounded-full bg-gs-light px-2 py-0.5 text-xs text-gs-gray">Built-in</span>
                  )}
                </div>
                <p className="text-xs tabular-nums text-gs-gray sm:text-right sm:text-sm sm:text-gs-black">
                  {/* Above the row's covering link, so it opens the filtered Users list instead of the role. */}
                  <Link href={r.usersHref} className="relative z-[1] hover:underline">
                    {r.people}
                    <span className="sm:hidden"> {r.people === 1 ? "person" : "people"}</span>
                  </Link>
                </p>
                <div className="flex flex-wrap items-center gap-2 text-xs text-gs-gray">
                  {r.permissionCount === null ? (
                    <span className="font-medium text-gs-black">All permissions</span>
                  ) : (
                    <>
                      <span className="flex items-center gap-2">
                        <span aria-hidden className="h-1.5 w-12 overflow-hidden rounded-full bg-gs-gray/15">
                          <span
                            className="block h-full rounded-full bg-gs-red/70"
                            style={{ width: `${(r.permissionCount / TOTAL_PERMISSIONS) * 100}%` }}
                          />
                        </span>
                        <span className="tabular-nums">
                          {r.permissionCount} of {TOTAL_PERMISSIONS}
                        </span>
                      </span>
                      {r.setNames.length > 0 && (
                        <span
                          className="rounded-full bg-sky-50 px-1.5 py-px text-[10px] font-medium text-sky-800"
                          title={`Permission Sets: ${r.setNames.join(", ")}`}
                        >
                          + {r.setNames.length === 1 ? r.setNames[0] : `${r.setNames.length} sets`}
                        </span>
                      )}
                      {r.changed && (
                        <span className="rounded-full bg-amber-50 px-1.5 py-px text-[10px] font-medium text-amber-700" title="Differs from the original permissions">
                          Edited
                        </span>
                      )}
                    </>
                  )}
                </div>
                <Chevron />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Admin → Roles & Permissions. Every person has one role; a role decides what they can do. Built-in
 * roles come first, then the roles Admins have added (each based on a built-in role). Opening a role
 * shows its permissions and Permission Sets as switches. The sets themselves are defined on their own
 * page, linked at the bottom.
 */
export default async function RolesPage({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) redirect("/");
  const { deleted } = await searchParams;

  const [rolePermissionRows, builtinCounts, customRoles, setCount, setHolders, setLinks] = await Promise.all([
    prisma.rolePermission.findMany({ select: { role: true, permission: true } }),
    prisma.userRole.groupBy({
      by: ["role"],
      where: { customRoleId: null, user: { isActive: true } },
      _count: { _all: true },
    }),
    prisma.customRole.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        description: true,
        baseRole: true,
        permissions: { select: { permission: true } },
        _count: { select: { userRoles: { where: { user: { isActive: true } } } } },
      },
    }),
    prisma.accessRole.count(),
    prisma.userAccessRole.groupBy({ by: ["userId"], where: { user: { isActive: true } } }),
    prisma.roleAccessRole.findMany({
      select: { role: true, customRoleId: true, accessRole: { select: { name: true } } },
      orderBy: { accessRole: { name: "asc" } },
    }),
  ]);
  const setNamesFor = (match: (l: (typeof setLinks)[number]) => boolean) =>
    setLinks.filter(match).map((l) => l.accessRole.name);
  const rolesWithSets = new Set(setLinks.map((l) => l.customRoleId ?? l.role)).size;

  const builtinRows: Row[] = ROLE_VALUES.map((role) => {
    const saved = rolePermissionRows.filter((r) => r.role === role && isPermissionKey(r.permission)).map((r) => r.permission);
    const defaults: string[] = isEditableRole(role) ? DEFAULT_ROLE_PERMISSIONS[role] : [];
    return {
      href: `/admin/roles/${roleSlug(role)}`,
      usersHref: `/admin/users?role=${role}`,
      name: ROLE_LABELS[role],
      summary: ROLE_SUMMARY[role],
      basedOn: null,
      people: builtinCounts.find((c) => c.role === role)?._count._all ?? 0,
      permissionCount: role === "ADMIN" ? null : saved.length,
      changed: isEditableRole(role) && !(saved.length === defaults.length && defaults.every((k) => saved.includes(k))),
      setNames: role === "ADMIN" ? [] : setNamesFor((l) => l.customRoleId === null && l.role === role),
    };
  });

  const customRows: Row[] = customRoles.map((r) => ({
    href: `/admin/roles/${r.id}`,
    usersHref: `/admin/users?role=${encodeURIComponent(customRoleOption(r.id))}`,
    name: r.name,
    summary: r.description || ROLE_SUMMARY[r.baseRole],
    basedOn: ROLE_LABELS[r.baseRole],
    people: r._count.userRoles,
    permissionCount: r.permissions.filter((p) => isPermissionKey(p.permission)).length,
    changed: false,
    setNames: setNamesFor((l) => l.customRoleId === r.id),
  }));

  return (
    <div className="page-lg">
      <PageHeader
        title="Roles & Permissions"
        description="Every person has one role. A role decides what they can do: its permissions apply everywhere, and it covers their own cluster or team. Open a role to change its permissions."
        actions={
          <Link href="/admin/roles/new" className="btn btn-primary">
            + Add role
          </Link>
        }
      />

      {deleted === "1" && (
        <div role="status" className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          Role deleted. Anyone who had it was moved to the role you chose.
        </div>
      )}

      <section aria-labelledby="builtin-heading" className="mt-6">
        <h2 id="builtin-heading" className="mb-2 text-sm font-semibold text-gs-black">
          Built-in roles
        </h2>
        <RoleList rows={builtinRows} />
      </section>

      <section aria-labelledby="custom-heading" className="mt-8">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="custom-heading" className="text-sm font-semibold text-gs-black">
            Custom roles
          </h2>
          <p className="text-xs text-gs-gray">Each works like the built-in role it&apos;s based on, with its own permissions.</p>
        </div>
        <RoleList
          rows={customRows}
          empty={
            <>
              <p>No custom roles yet.</p>
              <p className="mt-1 text-xs">
                Add one when a group of people needs a different mix of permissions — for example a{" "}
                <span className="font-medium text-gs-black">QA Tester</span> based on Contributor that can close bugs.
              </p>
              <Link href="/admin/roles/new" className="btn btn-secondary btn-sm mt-4">
                + Add role
              </Link>
            </>
          }
        />
      </section>

      <section
        aria-labelledby="sets-heading"
        className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-dashed border-gs-gray/30 bg-gs-light/40 px-5 py-4"
      >
        <div className="min-w-0 max-w-2xl">
          <h2 id="sets-heading" className="text-sm font-semibold text-gs-black">
            Permission Sets
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-gs-gray">
            Named bundles of permissions. Switch a set on for a whole role from the role&apos;s page, or give it to
            one person from their user page.
            <span className="text-gs-black">
              {" "}
              {setCount} {setCount === 1 ? "set" : "sets"} · on {rolesWithSets} {rolesWithSets === 1 ? "role" : "roles"} ·
              given to {setHolders.length} {setHolders.length === 1 ? "person" : "people"} directly.
            </span>
          </p>
        </div>
        <Link href="/admin/roles/permission-sets" className="btn btn-secondary btn-sm">
          Manage Permission Sets
        </Link>
      </section>
    </div>
  );
}
