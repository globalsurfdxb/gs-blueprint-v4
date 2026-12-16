import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { updateUser, setUserPassword, changeUserRole, deleteUser, reassignAndDeleteUser } from "@/lib/actions/users";
import { UserHeader } from "./user-header";
import { DeleteUserButton } from "./delete-user-button";
import { ReassignDeleteForm } from "./reassign-delete-form";
import { labelsFor } from "@/lib/access/catalog";
import { permissionsOfAssignment, roleSlug, roleTakesPermissions, setLinksOfAssignment } from "@/lib/access/roles";
import { loadRoleGrants } from "@/lib/access/role-grants";
import { roleLabel, type RoleValue } from "@/lib/user-roles";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PasswordInput } from "@/components/password-input";
import { Select } from "@/components/select";
import { addCoLeadLink, removeCoLeadLink } from "@/lib/actions/co-lead-links";
import { canCoLeadWith } from "@/lib/co-lead-links";
import { isCoLeadCandidate } from "@/lib/co-leads";
import { CoLeadLinksEditor } from "./co-lead-links-editor";

export default async function EditUserPage({ params }: { params: Promise<{ id: string }> }) {
  const currentUser = await getCurrentUser();
  if (!currentUser || !isSuperAdmin(currentUser)) {
    redirect("/");
  }

  const { id } = await params;
  const [user, clusters, activeUsers, { rolePermissionRows, roleSetLinks }, customRoles, coLeadLinks, coLeadsWithThem] = await Promise.all([
    prisma.user.findUnique({
      where: { id },
      include: {
        roles: {
          include: {
            cluster: true,
            pod: true,
            restrictedPods: { include: { pod: true } },
            customRole: { select: { id: true, name: true, permissions: { select: { permission: true } } } },
          },
        },
      },
    }),
    prisma.cluster.findMany({ include: { pods: true }, orderBy: { name: "asc" } }),
    prisma.user.findMany({
      where: { isActive: true, id: { not: id } },
      include: { roles: { include: { pod: true, customRole: { select: { name: true } } } } },
      orderBy: { name: "asc" },
    }),
    loadRoleGrants(),
    prisma.customRole.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, baseRole: true } }),
    // Co-Lead links (LeadCoLeadLink): the Leads this person co-leads with, and who co-leads with them.
    prisma.leadCoLeadLink.findMany({
      where: { coLeadUserId: id },
      orderBy: { createdAt: "asc" },
      include: {
        lead: {
          select: {
            name: true,
            isActive: true,
            taskGroupsLed: { select: { podId: true, clusterId: true, project: { select: { archivedAt: true } } } },
          },
        },
      },
    }),
    prisma.leadCoLeadLink.findMany({
      where: { leadUserId: id },
      orderBy: { createdAt: "asc" },
      select: { coLead: { select: { name: true } } },
    }),
  ]);

  if (!user) notFound();

  // The role, shown beside the name with what it lets them do. Access comes from the role alone: its permissions
  // and the Permission Sets switched on for it. Every user holds exactly one role row.
  const roleRow = user.roles[0] ?? null;
  const roleSummary = (r: NonNullable<typeof roleRow>) => {
    if (r.role === "ADMIN") return "Every permission, including users, roles and backups.";
    if (r.role === "MANAGER") return "Every permission, agency-wide, except users, roles and backups.";
    if (!roleTakesPermissions(r)) return "No cluster: a Dependency Tracker coordinator, so the role's permissions don't apply.";
    const labels = labelsFor(permissionsOfAssignment(r, rolePermissionRows, roleSetLinks));
    const sets = setLinksOfAssignment(r, roleSetLinks).map((l) => l.name);
    const via = sets.length > 0 ? ` Includes the ${sets.join(", ")} permission set${sets.length > 1 ? "s" : ""}.` : "";
    return labels.length > 0 ? `Permissions from this role: ${labels.join(", ")}.${via}` : "This role has no account-wide permissions.";
  };
  const headerRole = roleRow
    ? {
        label: roleLabel(roleRow),
        scope: [
          roleRow.cluster?.name,
          roleRow.pod?.name,
          roleRow.restrictedPods.length > 0 ? `Restricted to ${roleRow.restrictedPods.map((rp) => rp.pod.name).join(", ")}` : null,
        ]
          .filter(Boolean)
          .join(" · "),
        href: `/admin/roles/${roleRow.customRole ? roleRow.customRole.id : roleSlug(roleRow.role as RoleValue)}`,
        summary: roleSummary(roleRow),
      }
    : null;
  const roleEdit = roleRow
    ? {
        clusters,
        customRoles,
        defaults: {
          role: roleRow.role,
          customRoleId: roleRow.customRoleId,
          clusterId: roleRow.clusterId,
          podId: roleRow.podId,
          restrictedPodIds: roleRow.restrictedPods.map((rp) => rp.podId),
        },
        action: changeUserRole.bind(null, user.id, roleRow.id),
      }
    : null;

  const updateUserWithId = updateUser.bind(null, user.id);
  const setUserPasswordWithId = setUserPassword.bind(null, user.id);
  const deleteUserWithId = deleteUser.bind(null, user.id);
  const reassignAndDeleteWithId = reassignAndDeleteUser.bind(null, user.id);
  const canDelete = user.id !== currentUser.id;

  const leavingRole = user.roles[0];
  const sameRole = (u: (typeof activeUsers)[number]) =>
    !!leavingRole &&
    u.roles.some(
      (r) => r.role === leavingRole.role && r.customRoleId === leavingRole.customRoleId && r.podId === leavingRole.podId,
    );
  const candidates = [...activeUsers]
    .sort((a, b) => Number(sameRole(b)) - Number(sameRole(a)))
    .map((u) => ({
      id: u.id,
      label: `${u.name} — ${u.roles[0] ? roleLabel(u.roles[0]) : "No role"}${u.roles[0]?.pod ? ` · ${u.roles[0].pod.name}` : ""}${sameRole(u) ? " (same role)" : ""}`,
    }));
  const defaultTargetId = activeUsers.find(sameRole)?.id ?? "";

  // Co-Lead links: shown for a Lead, or for anyone who still has links (e.g. their role changed since).
  const isLeadRole = roleRow?.role === "LEAD";
  const linkedLeadIds = new Set(coLeadLinks.map((l) => l.leadUserId));
  const coLeadLinkRows = coLeadLinks.map((l) => ({
    id: l.id,
    leadName: l.lead.name,
    // The Lead's teams this link reaches: on live projects, in this person's department.
    teams: l.lead.taskGroupsLed.filter(
      (g) => g.project.archivedAt === null && !!roleRow && isCoLeadCandidate(roleRow, g),
    ).length,
    leadInactive: !l.lead.isActive,
  }));
  const coLeadLinkOptions =
    isLeadRole && user.isActive
      ? activeUsers
          .filter((u) => !linkedLeadIds.has(u.id) && u.roles.some((l) => canCoLeadWith(roleRow, l)))
          .map((u) => ({ id: u.id, label: `${u.name}${u.roles[0]?.pod ? ` · ${u.roles[0].pod.name}` : ""}` }))
      : [];

  return (
    <div className="page-md">
      <UserHeader name={user.name} role={headerRole} edit={roleEdit} />

      <ActionForm
        action={updateUserWithId}
        className="mt-6 flex flex-col gap-4 rounded-lg border border-gs-gray/15 bg-white p-6"
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="name" className="text-sm font-medium">Name</label>
          <input
            id="name"
            name="name"
            defaultValue={user.name}
            required
            className="field"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="email" className="text-sm font-medium">Email</label>
          <input
            id="email"
            name="email"
            type="email"
            defaultValue={user.email}
            required
            className="field"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="location" className="text-sm font-medium">Location</label>
          <Select
            id="location"
            name="location"
            defaultValue={user.location}
            className="field"
          >
            <option value="DUBAI">Dubai</option>
            <option value="INDIA">India</option>
          </Select>
        </div>

        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" name="isActive" defaultChecked={user.isActive} />
          Active
        </label>

        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" name="restrictToOwnTasks" defaultChecked={user.restrictToOwnTasks} />
            Only see their own tasks
          </label>
          <p className="ml-6 text-xs text-gs-gray">
            For a Lead who shouldn&apos;t see teammates&apos; work: they then see only tasks assigned to or created by
            them, and none of the other people in their group.
          </p>
        </div>

        <div className="mt-2 flex items-center gap-3">
          <button
            type="submit"
            className="btn btn-primary self-start"
          >
            Save Changes
          </button>
        </div>
      </ActionForm>

      <ActionForm
        action={setUserPasswordWithId}
        successMessage={`Password updated for ${user.name}.`}
        className="mt-4 flex flex-col gap-4 rounded-lg border border-gs-gray/15 bg-white p-6"
      >
        <div>
          <h2 className="text-sm font-semibold">Set a new password</h2>
          <p className="mt-1 text-xs text-gs-gray">
            Replaces {user.id === currentUser.id ? "your" : "their"} current password straight away. Share the new one
            with {user.id === currentUser.id ? "yourself securely" : "them securely"}; it can be changed again from the profile page.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="newPassword" className="text-sm font-medium">New password</label>
            <PasswordInput
              id="newPassword"
              name="newPassword"
              autoComplete="new-password"
              minLength={8}
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="confirmPassword" className="text-sm font-medium">Confirm new password</label>
            <PasswordInput
              id="confirmPassword"
              name="confirmPassword"
              autoComplete="new-password"
              minLength={8}
              required
            />
          </div>
        </div>
        <SubmitButton pendingLabel="Updating…" className="btn btn-secondary self-start">
          Update Password
        </SubmitButton>
      </ActionForm>

      {(isLeadRole || coLeadLinkRows.length > 0 || coLeadsWithThem.length > 0) && (
        <CoLeadLinksEditor
          userName={user.name}
          isLead={isLeadRole && user.isActive}
          department={roleRow?.pod?.name ?? null}
          links={coLeadLinkRows}
          options={coLeadLinkOptions}
          coLeadsWithThem={coLeadsWithThem.map((c) => c.coLead.name)}
          addAction={addCoLeadLink.bind(null, user.id)}
          removeAction={removeCoLeadLink.bind(null, user.id)}
        />
      )}

      {canDelete && (
        <div className="mt-4">
          <DeleteUserButton userName={user.name} action={deleteUserWithId} />
          <p className="mt-2 text-xs text-gs-gray">
            Only works for accounts with no projects, tasks, or other activity tied to them. For
            anyone with history, deactivate them (Active checkbox above), then use Reassign &amp;
            delete.
          </p>
        </div>
      )}

      {canDelete && !user.isActive && (
        <ReassignDeleteForm
          userName={user.name}
          candidates={candidates}
          defaultTargetId={defaultTargetId}
          action={reassignAndDeleteWithId}
        />
      )}
    </div>
  );
}
