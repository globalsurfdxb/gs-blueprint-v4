"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Select } from "@/components/select";

export type CoLeadLinkRow = { id: string; leadName: string; teams: number; leadInactive: boolean };

/**
 * Users & Roles → a Lead's page: the Leads this person co-leads with (LeadCoLeadLink). Each link makes them a co-Lead of
 * every team that Lead leads in their department, on every project, now and later. Also lists, read-only, who co-leads
 * with this person.
 */
export function CoLeadLinksEditor({
  userName,
  isLead,
  department,
  links,
  options,
  coLeadsWithThem,
  addAction,
  removeAction,
}: {
  userName: string;
  isLead: boolean;
  department: string | null;
  links: CoLeadLinkRow[];
  options: { id: string; label: string }[];
  coLeadsWithThem: string[];
  addAction: (formData: FormData) => void;
  removeAction: (linkId: string, formData: FormData) => void;
}) {
  const [pick, setPick] = useState("");

  return (
    <section className="mt-4 flex flex-col gap-3 rounded-lg border border-gs-gray/15 bg-white p-6">
      <div>
        <h2 className="text-sm font-semibold">Co-Lead with other Leads</h2>
        <p className="mt-1 text-xs text-gs-gray">
          {userName} co-leads every team the chosen Lead leads{department ? ` in ${department}` : ""}, on every project,
          including teams they take on later, with the same access as that Lead: all its tasks, reviews and approvals,
          Content Calendar, dashboard figures and Lead notifications, plus the tasks that Lead created or was given in other
          teams. To add a co-Lead on one project only, use Co-Leads
          on that project&apos;s team instead.
        </p>
      </div>

      {!isLead && (
        <p className="rounded-md bg-gs-light px-3 py-2 text-xs text-gs-gray">
          {`${userName} isn't a Lead, so they can't co-lead.`}
          {links.length > 0 ? " The links below do nothing until they are a Lead again." : ""}
        </p>
      )}

      {links.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {links.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-3 rounded-md bg-gs-light/60 px-3 py-2 text-sm">
              <span>
                Co-leads with <span className="font-medium">{l.leadName}</span>
                <span className="ml-1.5 text-xs text-gs-gray">
                  · {l.teams} team{l.teams === 1 ? "" : "s"} today
                  {l.leadInactive ? " · this Lead is inactive" : ""}
                </span>
              </span>
              <ActionForm
                action={removeAction.bind(null, l.id)}
                successMessage={`${userName} no longer co-leads with ${l.leadName}.`}
                onSubmit={(e) => {
                  if (!confirm(`Stop ${userName} co-leading with ${l.leadName}? They lose access to all of ${l.leadName}'s teams straight away.`)) {
                    e.preventDefault();
                  }
                }}
              >
                <SubmitButton className="text-xs text-gs-red hover:underline">Remove</SubmitButton>
              </ActionForm>
            </li>
          ))}
        </ul>
      )}

      {isLead &&
        (options.length > 0 ? (
          <ActionForm
            action={addAction}
            successMessage="Co-Lead link added."
            onSuccess={() => setPick("")}
            className="flex flex-wrap items-end gap-2"
          >
            <label className="flex flex-col gap-1 text-xs font-medium text-gs-gray">
              Co-lead with
              <Select
                name="leadUserId"
                required
                value={pick}
                onChange={(e) => setPick(e.target.value)}
                className="field field-sm w-72 max-w-full"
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
          <p className="text-xs text-gs-gray">
            {links.length > 0 ? "No other Leads in this department to add." : "There are no other Leads in this department."}
          </p>
        ))}

      {coLeadsWithThem.length > 0 && (
        <p className="border-t border-gs-gray/10 pt-3 text-xs text-gs-gray">
          Co-lead{coLeadsWithThem.length === 1 ? "s" : ""} with {userName}:{" "}
          <span className="font-medium text-gs-black">{coLeadsWithThem.join(", ")}</span> (set on their own page).
        </p>
      )}
    </section>
  );
}
