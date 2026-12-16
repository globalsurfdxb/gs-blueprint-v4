"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Select } from "@/components/select";

/** `via`: the named Lead, when this co-Lead comes from a co-Lead link in Users & Roles rather than this project. */
export type CoLead = { id: string; name: string; inactive: boolean; via?: string };

/**
 * A team's co-Leads on this project: other Leads of the same department who lead the team beside its named Lead (see
 * TaskGroupCoLead). Shown under the team's header to whoever attaches and removes teams (Admin, the project's Cluster
 * Head, Account/Client Services).
 */
export function CoLeadsEditor({
  groupId,
  leadName,
  department,
  coLeads,
  options,
  addAction,
  removeAction,
}: {
  groupId: string;
  leadName: string;
  department: string | null;
  coLeads: CoLead[];
  options: { id: string; label: string }[];
  addAction: (groupId: string, formData: FormData) => void;
  removeAction: (groupId: string, coLeadId: string, formData: FormData) => void;
}) {
  const [pick, setPick] = useState("");
  const addWithId = addAction.bind(null, groupId);

  return (
    <div className="border-b border-gs-gray/10 bg-gs-light/40 px-4 py-3">
      <p className="text-xs text-gs-gray">
        Co-Leads lead this team beside {leadName}, with the same access on it: they see all its tasks, review and approve
        its work{department === "Social Media" ? ", run its Content Calendar" : ""} and get its Lead notifications. Only{" "}
        {department ? `${department} Leads` : "Leads of this department"} can be added.
      </p>

      {coLeads.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1.5">
          {coLeads.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 rounded-md bg-white px-3 py-1.5 text-sm">
              <span>
                {c.name}
                {c.inactive && <span className="ml-1.5 text-xs text-gs-gray">(not active as a Lead, so no access)</span>}
                {c.via && (
                  <span className="ml-1.5 text-xs text-gs-gray">
                    {`· co-leads every team ${c.via} leads (set in Users & Roles)`}
                  </span>
                )}
              </span>
              {c.via ? null : <ActionForm
                action={removeAction.bind(null, groupId, c.id)}
                successMessage={`${c.name} is no longer a co-Lead of this team.`}
                onSubmit={(e) => {
                  if (!confirm(`Remove ${c.name} as a co-Lead of this team? They lose its Lead access straight away.`)) {
                    e.preventDefault();
                  }
                }}
              >
                <SubmitButton className="text-xs text-gs-red hover:underline">Remove</SubmitButton>
              </ActionForm>}
            </li>
          ))}
        </ul>
      )}

      {options.length > 0 ? (
        <ActionForm
          action={addWithId}
          successMessage="Co-Lead added."
          onSuccess={() => setPick("")}
          className="mt-2 flex flex-wrap items-end gap-2"
        >
          <label className="flex flex-col gap-1 text-xs font-medium text-gs-gray">
            Add a co-Lead
            <Select
              name="userId"
              required
              value={pick}
              onChange={(e) => setPick(e.target.value)}
              className="field field-sm w-64 max-w-full"
            >
              <option value="" disabled>
                Choose a Lead…
              </option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </Select>
          </label>
          <SubmitButton pendingLabel="Adding…" className="btn btn-secondary btn-sm">
            Add
          </SubmitButton>
        </ActionForm>
      ) : (
        <p className="mt-2 text-xs text-gs-gray">
          {coLeads.length > 0 ? "No other Leads in this department to add." : "There are no other Leads in this department to add."}
        </p>
      )}
    </div>
  );
}
