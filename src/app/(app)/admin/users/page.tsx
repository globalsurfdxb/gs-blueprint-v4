import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/page-header";
import { Pagination, pageWindow, PAGE_SIZE } from "@/components/pagination";
import { AutoFilterForm } from "@/components/auto-filter-form";
import { Select } from "@/components/select";
import { ROLE_LABELS, ROLE_VALUES, customRoleOption, roleLabel } from "@/lib/user-roles";
import { hasUserFilters, parseUserFilters, userFilterQuery, userFilterWhere } from "@/lib/user-filters";
import { roleTakesPermissions, setLinksOfAssignment } from "@/lib/access/roles";
import { loadRoleGrants } from "@/lib/access/role-grants";

// A route handler (file download), not a page — a plain <a>, not <Link>, so the browser downloads it.
const EXPORT_HREF = "/admin/users/export";

const LABEL = "text-[11px] font-semibold uppercase tracking-wider text-gs-gray";

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const currentUser = await getCurrentUser();
  if (!currentUser || !isAdmin(currentUser)) {
    redirect("/");
  }

  const sp = await searchParams;
  const parsed = parseUserFilters(sp);

  const [clusters, permissionSets, customRoles, { roleSetLinks }] = await Promise.all([
    prisma.cluster.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, pods: { orderBy: { name: "asc" }, select: { id: true, name: true } } },
    }),
    prisma.accessRole.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.customRole.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    loadRoleGrants(),
  ]);

  // Team choices follow the chosen cluster. A team left over from a different cluster is dropped,
  // so changing the cluster never leaves an impossible combination that matches nobody.
  const chosenCluster = clusters.find((c) => c.id === parsed.cluster);
  const podOptions = chosenCluster
    ? chosenCluster.pods.map((p) => ({ id: p.id, label: p.name }))
    : parsed.cluster === "none"
      ? []
      : clusters.flatMap((c) => c.pods.map((p) => ({ id: p.id, label: `${p.name} · ${c.name}` })));
  const filters = { ...parsed, pod: podOptions.some((p) => p.id === parsed.pod) ? parsed.pod : "" };
  const anyFilter = hasUserFilters(filters);
  const where = userFilterWhere(filters, roleSetLinks);

  const [allCount, matchCount] = await Promise.all([prisma.user.count(), prisma.user.count({ where })]);
  const pg = pageWindow(matchCount, typeof sp.page === "string" ? sp.page : undefined);
  const users = await prisma.user.findMany({
    where,
    include: {
      roles: { include: { cluster: true, pod: true, customRole: { select: { name: true } } } },
      accessRoleGrants: { select: { accessRole: { select: { id: true, name: true } } } },
    },
    orderBy: { name: "asc" },
    skip: pg.skip,
    take: PAGE_SIZE,
  });
  const pageHref = (n: number) => `/admin/users${userFilterQuery(filters, n > 1 ? { page: String(n) } : {})}`;
  const exportHref = `${EXPORT_HREF}${userFilterQuery(filters)}`;

  return (
    <div>
      <PageHeader
        title={<>Users & Roles</>}
        actions={<>
          <div className="flex flex-wrap items-center gap-2">
          <a
            href={exportHref}
            className="btn btn-secondary"
            title={anyFilter ? "Download the users matching these filters" : "Download every user"}
          >
            {anyFilter ? "Export filtered" : "Export"}
          </a>
          <Link
            href="/admin/users/import"
            className="btn btn-secondary"
          >
            Import
          </Link>
          <Link
            href="/admin/users/new"
            className="btn btn-primary"
          >
            New User
          </Link>
        </div>
        </>}
      />

      {/* Filter bar — applies as you change it (search waits for a short pause). */}
      <AutoFilterForm className="mt-6 overflow-hidden rounded-xl border border-gs-gray/10 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="relative w-full sm:w-80">
            <svg
              aria-hidden
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gs-gray"
            >
              <circle cx="9" cy="9" r="5.5" />
              <path d="m13.5 13.5 3.5 3.5" />
            </svg>
            <label htmlFor="q" className="sr-only">Search users</label>
            <input
              id="q"
              name="q"
              type="search"
              defaultValue={filters.q}
              placeholder="Search by name or email…"
              autoComplete="off"
              className="field field-sm w-full pl-9"
            />
          </div>
          <div className="flex items-center gap-3 text-sm text-gs-gray">
            <span>
              {anyFilter ? `${matchCount} of ${allCount}` : allCount} {allCount === 1 ? "user" : "users"}
            </span>
            {anyFilter && (
              <Link href="/admin/users" className="font-medium text-gs-red hover:underline">
                Clear filters
              </Link>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-3 border-t border-gs-gray/10 bg-gs-light/40 px-4 py-3.5 sm:grid-cols-3 lg:grid-cols-6">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="role" className={LABEL}>Role</label>
            <Select id="role" name="role" defaultValue={filters.role} className="field field-sm w-full">
              <option value="">All roles</option>
              {customRoles.length === 0 ? (
                ROLE_VALUES.map((r) => (
                  <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                ))
              ) : (
                <>
                  <optgroup label="Built-in roles">
                    {ROLE_VALUES.map((r) => (
                      <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                    ))}
                  </optgroup>
                  <optgroup label="Custom roles">
                    {customRoles.map((c) => (
                      <option key={c.id} value={customRoleOption(c.id)}>{c.name}</option>
                    ))}
                  </optgroup>
                </>
              )}
            </Select>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="cluster" className={LABEL}>Cluster</label>
            <Select id="cluster" name="cluster" defaultValue={filters.cluster} className="field field-sm w-full">
              <option value="">All clusters</option>
              {clusters.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
              <option value="none">No cluster</option>
            </Select>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="pod" className={LABEL}>Team (pod)</label>
            <Select
              id="pod"
              name="pod"
              defaultValue={filters.pod}
              disabled={podOptions.length === 0}
              className="field field-sm w-full"
            >
              <option value="">{podOptions.length === 0 ? "No teams" : "All teams"}</option>
              {podOptions.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </Select>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="set" className={LABEL}>Permission set</label>
            <Select id="set" name="set" defaultValue={filters.set} className="field field-sm w-full">
              <option value="">Any</option>
              {permissionSets.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
              <option value="none">No permission set</option>
            </Select>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="location" className={LABEL}>Location</label>
            <Select id="location" name="location" defaultValue={filters.location} className="field field-sm w-full">
              <option value="">All locations</option>
              <option value="DUBAI">Dubai</option>
              <option value="INDIA">India</option>
            </Select>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="status" className={LABEL}>Status</label>
            <Select id="status" name="status" defaultValue={filters.status} className="field field-sm w-full">
              <option value="">Active and inactive</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          </div>
        </div>
      </AutoFilterForm>

      <div className="mt-4 overflow-hidden rounded-lg border border-gs-gray/15 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] text-sm">
            <thead className="border-b border-gs-gray/10 bg-gs-light/60 text-left text-[11px] font-semibold uppercase tracking-wider text-gs-gray">
              <tr>
                <th className="whitespace-nowrap px-4 py-3">Name</th>
                <th className="whitespace-nowrap px-4 py-3">Email</th>
                <th className="whitespace-nowrap px-4 py-3">Location</th>
                <th className="whitespace-nowrap px-4 py-3">Role</th>
                <th className="whitespace-nowrap px-4 py-3">Permission Sets</th>
                <th className="whitespace-nowrap px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {users.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-gs-gray">
                    {anyFilter ? (
                      <>
                        No users match these filters.{" "}
                        <Link href="/admin/users" className="font-medium text-gs-red hover:underline">
                          Clear filters
                        </Link>
                      </>
                    ) : (
                      "No users yet."
                    )}
                  </td>
                </tr>
              )}
              {users.map((u) => (
                <tr key={u.id} className="border-t border-gs-gray/10">
                  <td className="whitespace-nowrap px-4 py-3">
                    <Link href={`/admin/users/${u.id}`} className="font-medium hover:underline">
                      {u.name}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-gs-gray">{u.email}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-gs-gray">{u.location === "DUBAI" ? "Dubai" : "India"}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {u.roles.length === 0 && <span className="text-gs-gray">No role</span>}
                      {u.roles.map((r) => (
                        <span
                          key={r.id}
                          className="rounded-full bg-gs-light px-2 py-0.5 text-xs text-gs-black"
                        >
                          {roleLabel(r)}
                          {r.cluster ? ` · ${r.cluster.name}` : ""}
                          {r.pod ? ` · ${r.pod.name}` : ""}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {(() => {
                      // Sets switched on for the role come first (tinted, "via role"), then the person's own.
                      const direct = new Set(u.accessRoleGrants.map((g) => g.accessRole.id));
                      const viaRole = u.roles
                        .flatMap((r) => (roleTakesPermissions(r) ? setLinksOfAssignment(r, roleSetLinks) : []))
                        .filter((l) => !direct.has(l.accessRoleId));
                      if (viaRole.length === 0 && direct.size === 0) return <span className="text-gs-gray/60">—</span>;
                      return (
                        <div className="flex flex-wrap gap-1">
                          {viaRole.map((l) => (
                            <span
                              key={`role-${l.accessRoleId}`}
                              title="Comes with their role"
                              className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-xs text-sky-800"
                            >
                              {l.name} <span className="text-sky-700/70">· via role</span>
                            </span>
                          ))}
                          {u.accessRoleGrants.map((g) => (
                            <span
                              key={g.accessRole.id}
                              className="rounded-full border border-gs-gray/20 px-2 py-0.5 text-xs text-gs-gray"
                            >
                              {g.accessRole.name}
                            </span>
                          ))}
                        </div>
                      );
                    })()}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    {u.isActive ? (
                      <span className="text-gs-black">Active</span>
                    ) : (
                      <span className="text-gs-gray">Inactive</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination page={pg.page} pages={pg.pages} total={pg.total} pageSize={pg.pageSize} hrefFor={pageHref} noun="users" />
      </div>
    </div>
  );
}
