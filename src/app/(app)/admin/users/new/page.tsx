import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { createUser } from "@/lib/actions/users";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { RoleFields } from "../role-fields";
import { PageHeader } from "@/components/page-header";
import { Select } from "@/components/select";
import { labelsFor } from "@/lib/access/catalog";
import { loadRoleGrants } from "@/lib/access/role-grants";
import { ROLE_LABELS, ROLE_VALUES, customRoleOption } from "@/lib/user-roles";

export default async function NewUserPage() {
  const currentUser = await getCurrentUser();
  if (!currentUser || !isAdmin(currentUser)) {
    redirect("/");
  }

  const [clusters, permissionSets, { rolePermissionRows, roleSetLinks }, customRoles] = await Promise.all([
    prisma.cluster.findMany({
      include: { pods: true },
      orderBy: { name: "asc" },
    }),
    prisma.accessRole.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, permissions: { select: { permission: true } } },
    }),
    loadRoleGrants(),
    prisma.customRole.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, baseRole: true, permissions: { select: { permission: true } } },
    }),
  ]);

  // "Includes: …" under the Role select, so the admin sees what the chosen role grants before saving. Keyed by the
  // picker's value ("LEAD", or "custom:<id>" for a custom role). Counts the Permission Sets switched on for the role.
  const includes = (keys: string[], links: typeof roleSetLinks) => {
    const labels = labelsFor([...new Set([...keys, ...links.flatMap((l) => l.permissions)])]);
    const sets = links.map((l) => l.name);
    const via = sets.length > 0 ? ` With the ${sets.join(", ")} permission set${sets.length > 1 ? "s" : ""}.` : "";
    return labels.length > 0 ? `Includes: ${labels.join(", ")}.${via}` : "No account-wide permissions.";
  };
  const roleIncludes = Object.fromEntries([
    ...ROLE_VALUES.map((role) =>
      role === "ADMIN"
        ? [role, "Every permission."]
        : [
            role,
            includes(
              rolePermissionRows.filter((r) => r.role === role).map((r) => r.permission),
              roleSetLinks.filter((l) => l.customRoleId === null && l.role === role),
            ),
          ],
    ),
    ...customRoles.map((c) => [
      customRoleOption(c.id),
      `Works like ${ROLE_LABELS[c.baseRole]}. ${includes(
        c.permissions.map((p) => p.permission),
        roleSetLinks.filter((l) => l.customRoleId === c.id),
      )}`,
    ]),
  ]);

  return (
    <div className="page-sm">
      <PageHeader
        title="New User"
      />

      <ActionForm action={createUser} successMessage="User created." className="mt-6 flex flex-col gap-4 rounded-lg border border-gs-gray/15 bg-white p-6">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="name" className="text-sm font-medium">Name</label>
          <input
            id="name"
            name="name"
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
            required
            className="field"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="password" className="text-sm font-medium">Initial Password</label>
          <input
            id="password"
            name="password"
            type="text"
            required
            minLength={8}
            className="field"
          />
          <p className="text-xs text-gs-gray">Share this with the user directly. There is no password-reset flow in v1.</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="location" className="text-sm font-medium">Location</label>
          <Select
            id="location"
            name="location"
            defaultValue="DUBAI"
            className="field"
          >
            <option value="DUBAI">Dubai</option>
            <option value="INDIA">India</option>
          </Select>
        </div>

        <RoleFields
          clusters={clusters}
          customRoles={customRoles.map((c) => ({ id: c.id, name: c.name, baseRole: c.baseRole }))}
          roleIncludes={roleIncludes}
        />

        <fieldset className="flex flex-col gap-2 rounded-md border border-gs-gray/15 p-4">
          <legend className="px-1 text-sm font-medium">Permission Sets (optional)</legend>
          <p className="text-xs text-gs-gray">
            Extra permissions for this person only, on top of the role. Sets everyone with a role should have are
            switched on from the role&apos;s page instead. You can change these later on the user&apos;s page.
          </p>
          {permissionSets.length === 0 ? (
            <p className="text-xs text-gs-gray">
              None yet. Create them in{" "}
              <a href="/admin/roles/permission-sets" target="_blank" rel="noreferrer" className="text-gs-red hover:underline">
                Admin → Roles &amp; Permissions
              </a>
              .
            </p>
          ) : (
            permissionSets.map((s) => {
              const labels = labelsFor(s.permissions.map((p) => p.permission));
              return (
                <label key={s.id} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="accessRoleIds" value={s.id} className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    <span className="font-medium">{s.name}</span>
                    <span className="block text-xs text-gs-gray">
                      {labels.length > 0 ? labels.join(", ") : "Grants no permissions"}
                    </span>
                  </span>
                </label>
              );
            })
          )}
        </fieldset>

        <SubmitButton
          pendingLabel="Creating…"
          className="btn btn-primary mt-2 self-start"
        >
          Create User
        </SubmitButton>
      </ActionForm>
    </div>
  );
}
