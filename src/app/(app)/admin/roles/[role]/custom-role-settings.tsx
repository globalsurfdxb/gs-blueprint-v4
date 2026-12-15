"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Select } from "@/components/select";
import { deleteCustomRole, updateCustomRoleDetails } from "@/lib/actions/roles";

/** Rename a custom role or change its description. */
export function CustomRoleDetailsForm({ id, name, description }: { id: string; name: string; description: string | null }) {
  return (
    <ActionForm action={updateCustomRoleDetails} successMessage="Role details saved." className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">Name</span>
        <input name="name" required minLength={2} maxLength={60} defaultValue={name} className="field field-sm w-full" />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">
          Description <span className="font-normal text-gs-gray">(optional)</span>
        </span>
        <textarea
          name="description"
          maxLength={200}
          rows={2}
          defaultValue={description ?? ""}
          placeholder="Who this role is for"
          className="field w-full resize-y py-2"
        />
      </label>
      <SubmitButton pendingLabel="Saving…" className="btn btn-secondary btn-sm self-start">
        Save details
      </SubmitButton>
    </ActionForm>
  );
}

/**
 * Delete a custom role. When people hold it, the Admin first picks where they go: the built-in role it
 * is based on, or another custom role based on the same one, so nobody's team or cluster changes.
 */
export function DeleteCustomRole({
  id,
  name,
  people,
  moveOptions,
}: {
  id: string;
  name: string;
  /** Everyone holding the role, active or not. */
  people: number;
  moveOptions: { value: string; label: string }[];
}) {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="self-start text-xs font-medium text-gs-red hover:underline">
        Delete this role…
      </button>
    );
  }

  return (
    <ActionForm
      action={deleteCustomRole}
      onSubmit={(e) => {
        if (!confirm(`Delete the "${name}" role? This can't be undone.`)) e.preventDefault();
      }}
      className="flex flex-col gap-3 rounded-lg border border-gs-red/25 bg-gs-red/[0.03] p-3"
    >
      <input type="hidden" name="id" value={id} />
      {people > 0 ? (
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">
            Move its {people} {people === 1 ? "person" : "people"} to
          </span>
          <Select name="moveTo" required defaultValue={moveOptions[0]?.value} className="field field-sm w-full">
            {moveOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
          <span className="text-xs text-gs-gray">
            Their cluster and team stay the same; they get the permissions of the role you choose.
          </span>
        </label>
      ) : (
        <p className="text-xs text-gs-gray">Nobody has this role, so nobody is affected.</p>
      )}
      <div className="flex items-center gap-2">
        <SubmitButton pendingLabel="Deleting…" className="btn btn-danger btn-sm">
          Delete role
        </SubmitButton>
        <button type="button" onClick={() => setOpen(false)} className="btn btn-secondary btn-sm">
          Cancel
        </button>
      </div>
    </ActionForm>
  );
}
