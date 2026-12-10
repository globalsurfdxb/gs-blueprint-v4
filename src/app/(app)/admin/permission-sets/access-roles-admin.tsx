"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import type { PermissionDef } from "@/lib/access/catalog";
import { createAccessRole, updateAccessRole, deleteAccessRole } from "@/lib/actions/access-roles";

type RoleRow = {
  id: string;
  name: string;
  description: string | null;
  permissions: string[];
  userCount: number;
};
type CatalogGroup = { group: string; items: PermissionDef[] };

/** The grouped permission checkboxes, shared by the create form and each role's edit form.
 * `selected` seeds which are ticked; the name is always "permissions" so the action reads them. */
function PermissionGrid({ catalog, selected }: { catalog: CatalogGroup[]; selected: string[] }) {
  const set = new Set(selected);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {catalog.map(({ group, items }) => (
        <fieldset key={group} className="rounded-lg border border-gs-gray/15 p-3">
          <legend className="px-1 text-[11px] font-semibold uppercase tracking-wider text-gs-gray">{group}</legend>
          <div className="flex flex-col gap-2">
            {items.map((p) => (
              <label key={p.key} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  name="permissions"
                  value={p.key}
                  defaultChecked={set.has(p.key)}
                  className="mt-0.5 h-4 w-4 shrink-0"
                />
                <span>
                  <span className="font-medium">{p.label}</span>
                  <span className="block text-xs text-gs-gray">{p.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

function CreatePanel({ catalog }: { catalog: CatalogGroup[] }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="btn btn-primary btn-sm">
        + New Permission Set
      </button>
    );
  }
  return (
    <ActionForm
      action={createAccessRole}
      successMessage="Permission set created."
      onSuccess={() => setOpen(false)}
      className="rounded-xl border border-gs-gray/15 bg-white p-4 shadow-sm"
    >
      <h2 className="text-sm font-semibold">New Permission Set</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          <span className="mb-1 block font-medium">Name</span>
          <input name="name" required maxLength={60} placeholder="e.g. Reporting Viewer" className="field w-full" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">Description <span className="text-gs-gray">(optional)</span></span>
          <input name="description" maxLength={200} placeholder="What this permission set is for" className="field w-full" />
        </label>
      </div>
      <p className="mb-2 mt-4 text-sm font-medium">Permissions</p>
      <PermissionGrid catalog={catalog} selected={[]} />
      <div className="mt-4 flex items-center gap-2">
        <SubmitButton className="btn btn-primary btn-sm">Create permission set</SubmitButton>
        <button type="button" onClick={() => setOpen(false)} className="btn btn-secondary btn-sm">
          Cancel
        </button>
      </div>
    </ActionForm>
  );
}

function RoleCard({ role, catalog }: { role: RoleRow; catalog: CatalogGroup[] }) {
  const [editing, setEditing] = useState(false);
  const grantedLabels = catalog
    .flatMap((g) => g.items)
    .filter((p) => role.permissions.includes(p.key))
    .map((p) => p.label);

  return (
    <div className="rounded-xl border border-gs-gray/15 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold">{role.name}</h3>
          {role.description && <p className="mt-0.5 text-sm text-gs-gray">{role.description}</p>}
          <p className="mt-1 text-xs text-gs-gray">
            {role.userCount} {role.userCount === 1 ? "user" : "users"} · {grantedLabels.length}{" "}
            {grantedLabels.length === 1 ? "permission" : "permissions"}
          </p>
        </div>
        {!editing && (
          <button type="button" onClick={() => setEditing(true)} className="btn btn-secondary btn-sm">
            Edit
          </button>
        )}
      </div>

      {!editing && grantedLabels.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {grantedLabels.map((label) => (
            <span key={label} className="rounded-full bg-gs-light px-2 py-0.5 text-xs text-gs-gray">
              {label}
            </span>
          ))}
        </div>
      )}
      {!editing && grantedLabels.length === 0 && (
        <p className="mt-3 text-xs text-gs-gray">No permissions yet — this role grants nothing until you add some.</p>
      )}

      {editing && (
        <ActionForm
          action={updateAccessRole}
          successMessage="Permission set updated."
          onSuccess={() => setEditing(false)}
          className="mt-4 border-t border-gs-gray/10 pt-4"
        >
          <input type="hidden" name="id" value={role.id} />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="mb-1 block font-medium">Name</span>
              <input name="name" required maxLength={60} defaultValue={role.name} className="field w-full" />
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Description <span className="text-gs-gray">(optional)</span></span>
              <input name="description" maxLength={200} defaultValue={role.description ?? ""} className="field w-full" />
            </label>
          </div>
          <p className="mb-2 mt-4 text-sm font-medium">Permissions</p>
          <PermissionGrid catalog={catalog} selected={role.permissions} />
          <div className="mt-4 flex items-center gap-2">
            <SubmitButton className="btn btn-primary btn-sm">Save changes</SubmitButton>
            <button type="button" onClick={() => setEditing(false)} className="btn btn-secondary btn-sm">
              Cancel
            </button>
          </div>
        </ActionForm>
      )}

      {editing && (
        <ActionForm
          action={deleteAccessRole}
          successMessage="Permission set deleted."
          onSubmit={(e) => {
            if (
              !confirm(
                `Delete the "${role.name}" permission set?` +
                  (role.userCount > 0
                    ? ` ${role.userCount} ${role.userCount === 1 ? "user" : "users"} will lose the permissions it grants.`
                    : ""),
              )
            ) {
              e.preventDefault();
            }
          }}
          className="mt-3 border-t border-gs-gray/10 pt-3"
        >
          <input type="hidden" name="id" value={role.id} />
          <SubmitButton className="text-xs font-medium text-gs-red hover:underline">Delete this permission set</SubmitButton>
        </ActionForm>
      )}
    </div>
  );
}

export function AccessRolesAdmin({ roles, catalog }: { roles: RoleRow[]; catalog: CatalogGroup[] }) {
  return (
    <div className="mt-6 flex flex-col gap-4">
      <CreatePanel catalog={catalog} />
      {roles.length === 0 ? (
        <p className="text-sm text-gs-gray">No permission sets yet. Create one above to start granting permissions.</p>
      ) : (
        roles.map((role) => <RoleCard key={role.id} role={role} catalog={catalog} />)
      )}
    </div>
  );
}
