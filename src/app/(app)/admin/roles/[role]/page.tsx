import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/page-header";
import { PERMISSION_CATALOG, labelsFor, permissionsByGroup } from "@/lib/access/catalog";
import {
  DEFAULT_ROLE_PERMISSIONS,
  ROLE_AUTHORITY,
  ROLE_SCOPE,
  ROLE_SUMMARY,
  isEditableRole,
  roleFromSlug,
  roleSlug,
} from "@/lib/access/roles";
import { ROLE_LABELS, customRoleOption, type RoleValue } from "@/lib/user-roles";
import type { Prisma } from "@/generated/prisma/client";
import { RolePermissionsEditor } from "./role-permissions-editor";
import { CustomRoleDetailsForm, DeleteCustomRole } from "./custom-role-settings";

const PEOPLE_SHOWN = 12;
const CARD = "rounded-xl border border-gs-gray/15 bg-white p-5 shadow-sm";
const CARD_TITLE = "text-sm font-semibold text-gs-black";

/**
 * One role: its permissions (switches, saved together), what it covers in its own cluster or team, and who
 * has it. Built-in roles are addressed by slug (/admin/roles/lead), custom roles by id.
 */
export default async function RolePage({
  params,
  searchParams,
}: {
  params: Promise<{ role: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user)) redirect("/");
  const [{ role: slug }, { created }] = await Promise.all([params, searchParams]);

  const builtin = roleFromSlug(slug);
  const custom = builtin
    ? null
    : await prisma.customRole.findUnique({
        where: { id: slug },
        include: {
          permissions: { select: { permission: true } },
          createdBy: { select: { name: true } },
        },
      });
  if (!builtin && !custom) notFound();

  const baseRole: RoleValue = builtin ?? custom!.baseRole;
  const roleValue = builtin ?? customRoleOption(custom!.id);
  const name = builtin ? ROLE_LABELS[builtin] : custom!.name;
  // Super Admin and Manager always hold every permission (what a Manager can't do is fixed in code).
  const locked = builtin !== null && !isEditableRole(builtin);
  const holders: Prisma.UserRoleWhereInput = builtin ? { role: builtin, customRoleId: null } : { customRoleId: custom!.id };

  const [savedRows, holdersList, siblings, allSets, setLinks] = await Promise.all([
    builtin
      ? prisma.rolePermission.findMany({ where: { role: builtin }, select: { permission: true } })
      : Promise.resolve(custom!.permissions),
    prisma.userRole.findMany({
      where: holders,
      select: {
        clusterId: true,
        cluster: { select: { name: true } },
        pod: { select: { name: true } },
        user: { select: { id: true, name: true, isActive: true } },
      },
      orderBy: { user: { name: "asc" } },
    }),
    // Where a custom role's people can go if it is deleted: its base role, or another custom role on the same base.
    custom
      ? prisma.customRole.findMany({
          where: { baseRole: custom.baseRole, id: { not: custom.id } },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
    prisma.accessRole.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, description: true, permissions: { select: { permission: true } } },
    }),
    // The Permission Sets switched on for this role (a built-in role's own; never its custom roles').
    prisma.roleAccessRole.findMany({
      where: builtin ? { role: builtin, customRoleId: null } : { customRoleId: custom!.id },
      select: { accessRoleId: true },
    }),
  ]);

  const catalogOrder = PERMISSION_CATALOG.map((p) => p.key as string);
  const inCatalogOrder = (keys: string[]) => catalogOrder.filter((k) => keys.includes(k));
  const saved = inCatalogOrder(savedRows.map((r) => r.permission));
  const defaults = builtin && isEditableRole(builtin) ? inCatalogOrder(DEFAULT_ROLE_PERMISSIONS[builtin]) : undefined;
  const sets = allSets.map((set) => {
    const keys = inCatalogOrder(set.permissions.map((p) => p.permission));
    return { id: set.id, name: set.name, description: set.description, permissions: keys, permissionLabels: labelsFor(keys) };
  });
  const savedSets = setLinks.map((l) => l.accessRoleId).filter((id) => sets.some((set) => set.id === id));

  const active = holdersList.filter((h) => h.user.isActive);
  const inactiveCount = holdersList.length - active.length;
  // A cluster-less Account/Client Services user (Dependency Tracker coordinator) takes none of the role's permissions.
  const coordinators = baseRole === "ACCOUNT_CLIENT_SERVICES" ? active.filter((h) => h.clusterId === null).length : 0;
  const affected = locked ? active.length : active.length - coordinators;
  const usersHref = `/admin/users?role=${encodeURIComponent(roleValue)}`;

  return (
    <div className="page-lg">
      <PageHeader
        eyebrow={
          <Link href="/admin/roles" className="hover:underline">
            Roles &amp; Permissions
          </Link>
        }
        title={name}
        description={custom ? custom.description || `Based on ${ROLE_LABELS[baseRole]}.` : ROLE_SUMMARY[baseRole]}
        actions={
          !locked && (
            <Link href={`/admin/roles/new?from=${encodeURIComponent(slug)}`} className="btn btn-secondary">
              Duplicate
            </Link>
          )
        }
      />

      {created === "1" && custom && (
        <div role="status" className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <span className="font-semibold">{custom.name} is ready.</span> Give it to people from their page in{" "}
          <Link href="/admin/users" className="font-medium underline">
            Users &amp; Roles
          </Link>{" "}
          (Role → Change), or pick it when creating a user.
        </div>
      )}

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <RolePermissionsEditor
            key={`${saved.join(",")}|${savedSets.join(",")}`}
            roleValue={roleValue}
            roleName={name}
            sets={sets}
            savedSets={savedSets}
            catalog={permissionsByGroup()}
            saved={saved}
            defaults={defaults}
            locked={locked}
            people={affected}
          />
          {coordinators > 0 && (
            <p className="text-xs text-gs-gray">
              {coordinators} {coordinators === 1 ? "person has" : "people have"} this role without a cluster (Dependency
              Tracker {coordinators === 1 ? "coordinator" : "coordinators"}). This role&apos;s permissions and Permission Sets don&apos;t apply to them.
            </p>
          )}
        </div>

        <aside className="flex flex-col gap-4">
          <section className={CARD} aria-labelledby="about-heading">
            <h2 id="about-heading" className={CARD_TITLE}>
              About this role
            </h2>
            <dl className="mt-3 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
              <dt className="text-gs-gray">Type</dt>
              <dd>{custom ? "Custom" : "Built-in"}</dd>
              {custom && (
                <>
                  <dt className="text-gs-gray">Based on</dt>
                  <dd>
                    <Link href={`/admin/roles/${roleSlug(baseRole)}`} className="font-medium hover:underline">
                      {ROLE_LABELS[baseRole]}
                    </Link>
                  </dd>
                </>
              )}
              <dt className="text-gs-gray">Applies to</dt>
              <dd>{ROLE_SCOPE[baseRole]}</dd>
              <dt className="text-gs-gray">People</dt>
              <dd>
                {active.length} active
                {inactiveCount > 0 && <span className="text-gs-gray"> · {inactiveCount} inactive</span>}
              </dd>
              {custom?.createdBy && (
                <>
                  <dt className="text-gs-gray">Added by</dt>
                  <dd>{custom.createdBy.name}</dd>
                </>
              )}
            </dl>
          </section>

          <section className={CARD} aria-labelledby="authority-heading">
            <h2 id="authority-heading" className={CARD_TITLE}>
              In their own cluster or team
            </h2>
            <p className="mt-1 text-xs text-gs-gray">
              {custom
                ? `The same as ${ROLE_LABELS[baseRole]}. Fixed, and follows the cluster or team set on each person's page.`
                : "Fixed for this role. Follows the cluster or team set on each person's page."}
            </p>
            <ul className="mt-3 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-gs-black/80">
              {ROLE_AUTHORITY[baseRole].map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>

          <section className={CARD} aria-labelledby="people-heading">
            <div className="flex items-baseline justify-between gap-2">
              <h2 id="people-heading" className={CARD_TITLE}>
                People
              </h2>
              {holdersList.length > 0 && (
                <Link href={usersHref} className="text-xs font-medium text-gs-red hover:underline">
                  View in Users
                </Link>
              )}
            </div>
            {active.length === 0 ? (
              <p className="mt-2 text-xs text-gs-gray">
                Nobody active has this role yet. Give it to someone from their page in{" "}
                <Link href="/admin/users" className="text-gs-red hover:underline">
                  Users &amp; Roles
                </Link>
                .
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-gs-gray/10">
                {active.slice(0, PEOPLE_SHOWN).map((h) => (
                  <li key={h.user.id} className="py-2">
                    <Link href={`/admin/users/${h.user.id}`} className="text-sm font-medium hover:underline">
                      {h.user.name}
                    </Link>
                    {(h.pod || h.cluster) && (
                      <span className="block truncate text-xs text-gs-gray">
                        {[h.cluster?.name, h.pod?.name].filter(Boolean).join(" · ")}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {active.length > PEOPLE_SHOWN && (
              <Link href={usersHref} className="mt-2 inline-block text-xs font-medium text-gs-red hover:underline">
                and {active.length - PEOPLE_SHOWN} more
              </Link>
            )}
          </section>

          {custom && (
            <section className={CARD} aria-labelledby="settings-heading">
              <h2 id="settings-heading" className={CARD_TITLE}>
                Role details
              </h2>
              <div className="mt-3 flex flex-col gap-4">
                <CustomRoleDetailsForm id={custom.id} name={custom.name} description={custom.description} />
                <div className="border-t border-gs-gray/10 pt-3">
                  <DeleteCustomRole
                    id={custom.id}
                    name={custom.name}
                    people={holdersList.length}
                    moveOptions={[
                      { value: baseRole, label: `${ROLE_LABELS[baseRole]} (built-in)` },
                      ...siblings.map((s) => ({ value: customRoleOption(s.id), label: s.name })),
                    ]}
                  />
                </div>
              </div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
