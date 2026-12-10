"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Select } from "@/components/select";
import { assignAccessRole, unassignAccessRole } from "@/lib/actions/access-roles";

type Assigned = { id: string; name: string; permissionLabels: string[] };
type Available = { id: string; name: string };

/** Assign / unassign admin-managed Access Roles for one user. Grants are additive — each assigned
 * role only widens what the user can do (see /admin/permission-sets for the role definitions). */
export function AssignAccessRoles({
  userId,
  assigned,
  available,
}: {
  userId: string;
  assigned: Assigned[];
  available: Available[];
}) {
  const [pick, setPick] = useState("");

  return (
    <div className="mt-3 flex flex-col gap-3">
      {assigned.length === 0 ? (
        <p className="text-sm text-gs-gray">No permission sets assigned.</p>
      ) : (
        assigned.map((r) => (
          <div key={r.id} className="flex items-start justify-between gap-3 rounded-md border border-gs-gray/15 bg-white px-4 py-2.5">
            <div className="min-w-0">
              <span className="text-sm font-medium">{r.name}</span>
              {r.permissionLabels.length > 0 ? (
                <span className="mt-1 flex flex-wrap gap-1.5">
                  {r.permissionLabels.map((label) => (
                    <span key={label} className="rounded-full bg-gs-light px-2 py-0.5 text-xs text-gs-gray">
                      {label}
                    </span>
                  ))}
                </span>
              ) : (
                <span className="block text-xs text-gs-gray">Grants no permissions.</span>
              )}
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
            <span className="mb-1 block font-medium">Add a permission set</span>
            <Select name="accessRoleId" required value={pick} onChange={(e) => setPick(e.target.value)} className="field w-full">
              <option value="" disabled>Choose a permission set…</option>
              {available.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </Select>
          </label>
          <SubmitButton className="btn btn-secondary btn-sm">Assign</SubmitButton>
        </ActionForm>
      )}
    </div>
  );
}
