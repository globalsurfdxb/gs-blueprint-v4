"use client";

import Link from "next/link";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { createAccessRole, updateAccessRole, deleteAccessRole } from "@/lib/actions/access-roles";
import { PermissionGrid, type CatalogGroup } from "../_components/permission-grid";

type SetRow = {
  id: string;
  name: string;
  description: string | null;
  permissions: string[];
  userCount: number;
  /** Roles the set is switched on for. */
  roleNames: string[];
};

// Name | Permissions | Given to | action — shared by the header row and every set row.
const ROW_GRID = "md:grid md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_11rem_6rem] md:items-center md:gap-4";

function NameAndDescriptionFields({ name, description }: { name?: string; description?: string | null }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">
        <span className="mb-1 block font-medium">Name</span>
        <input name="name" required maxLength={60} defaultValue={name} placeholder="e.g. Reporting Viewer" className="field w-full" />
      </label>
      <label className="text-sm">
        <span className="mb-1 block font-medium">
          Description <span className="text-gs-gray">(optional)</span>
        </span>
        <input
          name="description"
          maxLength={200}
          defaultValue={description ?? ""}
          placeholder="What this permission set is for"
          className="field w-full"
        />
      </label>
    </div>
  );
}

function CreatePanel({ catalog, onClose }: { catalog: CatalogGroup[]; onClose: () => void }) {
  return (
    <ActionForm
      action={createAccessRole}
      successMessage="Permission set created."
      onSuccess={onClose}
      className="rounded-xl border border-gs-gray/15 bg-white p-4 shadow-sm"
    >
      <h3 className="text-sm font-semibold">New Permission Set</h3>
      <div className="mt-3">
        <NameAndDescriptionFields />
      </div>
      <p className="mb-2 mt-4 text-sm font-medium">Permissions</p>
      <PermissionGrid catalog={catalog} selected={[]} />
      <div className="mt-4 flex items-center gap-2">
        <SubmitButton className="btn btn-primary btn-sm">Create permission set</SubmitButton>
        <button type="button" onClick={onClose} className="btn btn-secondary btn-sm">
          Cancel
        </button>
      </div>
    </ActionForm>
  );
}

function SetListRow({ set, catalog }: { set: SetRow; catalog: CatalogGroup[] }) {
  const [editing, setEditing] = useState(false);
  const labels = catalog
    .flatMap((g) => g.items)
    .filter((p) => set.permissions.includes(p.key))
    .map((p) => p.label);

  return (
    <li className="px-4 py-3">
      <div className={`flex flex-col gap-2 ${ROW_GRID}`}>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-gs-black">{set.name}</p>
          {set.description && <p className="mt-0.5 line-clamp-2 text-xs text-gs-gray">{set.description}</p>}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {labels.length > 0 ? (
            labels.map((label) => (
              <span key={label} className="rounded-full bg-gs-light px-2 py-0.5 text-xs text-gs-gray">
                {label}
              </span>
            ))
          ) : (
            <span className="text-xs text-gs-gray">No permissions yet</span>
          )}
        </div>
        <div className="text-xs text-gs-gray md:text-right">
          {set.roleNames.length > 0 && (
            <p className="truncate" title={set.roleNames.join(", ")}>
              Roles: <span className="text-gs-black">{set.roleNames.join(", ")}</span>
            </p>
          )}
          <p className="tabular-nums">
            {set.userCount} {set.userCount === 1 ? "person" : "people"} directly
          </p>
        </div>
        <div className="md:text-right">
          {!editing && (
            <button type="button" onClick={() => setEditing(true)} className="btn btn-secondary btn-sm">
              Edit
            </button>
          )}
        </div>
      </div>

      {editing && (
        <div className="mt-3 rounded-lg border border-gs-gray/15 bg-gs-light/30 p-4">
          <ActionForm action={updateAccessRole} successMessage="Permission set updated." onSuccess={() => setEditing(false)}>
            <input type="hidden" name="id" value={set.id} />
            <NameAndDescriptionFields name={set.name} description={set.description} />
            <p className="mb-2 mt-4 text-sm font-medium">Permissions</p>
            <PermissionGrid catalog={catalog} selected={set.permissions} />
            <div className="mt-4 flex items-center gap-2">
              <SubmitButton className="btn btn-primary btn-sm">Save changes</SubmitButton>
              <button type="button" onClick={() => setEditing(false)} className="btn btn-secondary btn-sm">
                Cancel
              </button>
            </div>
          </ActionForm>
          <ActionForm
            action={deleteAccessRole}
            successMessage="Permission set deleted."
            onSubmit={(e) => {
              if (
                !confirm(
                  `Delete the "${set.name}" permission set?` +
                    (set.roleNames.length > 0 ? ` It will be switched off for ${set.roleNames.join(", ")}.` : "") +
                    (set.userCount > 0
                      ? ` ${set.userCount} ${set.userCount === 1 ? "person loses" : "people lose"} the permissions it gave them directly.`
                      : ""),
                )
              ) {
                e.preventDefault();
              }
            }}
            className="mt-3 border-t border-gs-gray/10 pt-3"
          >
            <input type="hidden" name="id" value={set.id} />
            <SubmitButton className="text-xs font-medium text-gs-red hover:underline">Delete this permission set</SubmitButton>
          </ActionForm>
        </div>
      )}
    </li>
  );
}

export function AccessRolesAdmin({ roles, catalog }: { roles: SetRow[]; catalog: CatalogGroup[] }) {
  const [creating, setCreating] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-gs-gray">
          Switch a set on for everyone with a role from that role&apos;s page in{" "}
          <Link href="/admin/roles" className="text-gs-red hover:underline">
            Roles &amp; Permissions
          </Link>
          , or for one person from their user page.
        </p>
        {!creating && (
          <button type="button" onClick={() => setCreating(true)} className="btn btn-primary btn-sm">
            + New Permission Set
          </button>
        )}
      </div>

      {creating && <CreatePanel catalog={catalog} onClose={() => setCreating(false)} />}

      <div className="overflow-hidden rounded-xl border border-gs-gray/15 bg-white shadow-sm">
        <div
          className={`hidden border-b border-gs-gray/10 bg-gs-light/60 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-gs-gray ${ROW_GRID}`}
        >
          <span>Permission set</span>
          <span>Permissions</span>
          <span className="text-right">Given to</span>
          <span />
        </div>
        {roles.length === 0 ? (
          <p className="px-4 py-6 text-sm text-gs-gray">No permission sets yet. Create one to start granting extra access.</p>
        ) : (
          <ul className="divide-y divide-gs-gray/10">
            {roles.map((set) => (
              <SetListRow key={set.id} set={set} catalog={catalog} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
