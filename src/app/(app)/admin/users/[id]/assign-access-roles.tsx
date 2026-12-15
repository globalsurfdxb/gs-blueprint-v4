"use client";

import { useState } from "react";
import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Select } from "@/components/select";
import { assignAccessRole, unassignAccessRole } from "@/lib/actions/access-roles";

type Assigned = { id: string; name: string; permissionLabels: string[] };
type FromRole = Assigned & { roleName: string; roleHref: string };
type Available = { id: string; name: string; viaRole?: boolean };

function PermissionChips({ labels }: { labels: string[] }) {
  return labels.length > 0 ? (
    <span className="mt-1 flex flex-wrap gap-1.5">
      {labels.map((label) => (
        <span key={label} className="rounded-full bg-gs-light px-2 py-0.5 text-xs text-gs-gray">
          {label}
        </span>
      ))}
    </span>
  ) : (
    <span className="block text-xs text-gs-gray">Grants no permissions.</span>
  );
}

/** Assign / unassign admin-managed Permission Sets for one user. Grants are additive — each set only widens
 * what the user can do (see /admin/roles/permission-sets for the set definitions). Sets switched on for the
 * user's role are listed read-only: they're changed on the role's page, for everyone with the role. */
export function AssignAccessRoles({
  userId,
  fromRole = [],
  assigned,
  available,
}: {
  userId: string;
  fromRole?: FromRole[];
  assigned: Assigned[];
  available: Available[];
}) {
  const [pick, setPick] = useState("");

  return (
    <div className="mt-3 flex flex-col gap-3">
      {fromRole.map((r) => (
        <div
          key={`role-${r.id}`}
          className="flex items-start justify-between gap-3 rounded-md border border-sky-200 bg-sky-50/60 px-4 py-2.5"
        >
          <div className="min-w-0">
            <span className="text-sm font-medium">{r.name}</span>
            <PermissionChips labels={r.permissionLabels} />
          </div>
          <span className="shrink-0 text-right text-xs text-gs-gray">
            From their role
            <Link href={r.roleHref} className="block text-sky-700 hover:underline">
              {r.roleName}
            </Link>
          </span>
        </div>
      ))}

      {assigned.length === 0 ? (
        <p className="text-sm text-gs-gray">
          {fromRole.length > 0 ? "No permission sets added for this person only." : "No permission sets assigned."}
        </p>
      ) : (
        assigned.map((r) => (
          <div key={r.id} className="flex items-start justify-between gap-3 rounded-md border border-gs-gray/15 bg-white px-4 py-2.5">
            <div className="min-w-0">
              <span className="text-sm font-medium">{r.name}</span>
              <PermissionChips labels={r.permissionLabels} />
            </div>
            <ActionForm action={unassignAccessRole} successMessage={`Removed "${r.name}".`}>
              <input type="hidden" name="userId" value={userId} />
              <input type="hidden" name="accessRoleId" value={r.id} />
              <SubmitButton className="shrink-0 text-xs text-gs-red hover:underline">Remove</SubmitButton>
            </ActionForm>
          </div>
        ))
      )}

      {available.length > 0 && (
        <ActionForm
          action={assignAccessRole}
          successMessage="Permission set assigned."
          onSuccess={() => setPick("")}
          className="flex items-end gap-2"
        >
          <input type="hidden" name="userId" value={userId} />
          <label className="flex-1 text-sm">
            <span className="mb-1 block font-medium">Add a permission set for this person</span>
            <Select name="accessRoleId" required value={pick} onChange={(e) => setPick(e.target.value)} className="field w-full">
              <option value="" disabled>Choose a permission set…</option>
              {available.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.viaRole ? `${r.name} (already from their role)` : r.name}
                </option>
              ))}
            </Select>
          </label>
          <SubmitButton className="btn btn-secondary btn-sm">Assign</SubmitButton>
        </ActionForm>
      )}
    </div>
  );
}
