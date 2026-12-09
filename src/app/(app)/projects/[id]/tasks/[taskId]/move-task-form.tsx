"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Select } from "@/components/select";

export type MoveDestination = {
  id: string;
  name: string;
  clientName: string;
  groups: { id: string; name: string }[];
};

/**
 * "Move to another project" control. Picking a destination project reveals that project's Task
 * Groups (cascade, like the role editor's cluster → pod) so the task can land in a group straight
 * away, or be left ungrouped for the receiving team to place. The server re-checks everything.
 */
export function MoveTaskForm({
  projects,
  action,
}: {
  projects: MoveDestination[];
  action: (formData: FormData) => void;
}) {
  const [projectId, setProjectId] = useState("");
  const selected = projects.find((p) => p.id === projectId);

  return (
    <section className="mt-4 rounded-lg border border-gs-gray/15 bg-white p-4">
      <h2 className="text-sm font-semibold uppercase text-gs-gray">Move to another project</h2>
      <p className="mt-1 text-xs text-gs-gray">
        Moves this task — and any subtasks — to another project in your cluster. Its Task Group,
        Sprint, bug sprint and page are cleared; time logs, comments and files come with it.
      </p>
      <ActionForm action={action} successMessage="" className="mt-3 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="destProjectId" className="text-xs font-medium text-gs-gray">
            Destination project
          </label>
          <Select
            id="destProjectId"
            name="destProjectId"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            required
            className="field"
          >
            <option value="" disabled>
              Select a project
            </option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.clientName}
              </option>
            ))}
          </Select>
        </div>

        {selected && selected.groups.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="destGroupId" className="text-xs font-medium text-gs-gray">
              Task Group (optional)
            </label>
            {/* Remount per project so a stale group selection can't carry across projects. */}
            <Select key={projectId} id="destGroupId" name="destGroupId" defaultValue="" className="field">
              <option value="">No group — place later</option>
              {selected.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
          </div>
        )}

        <SubmitButton pendingLabel="Moving…" className="btn btn-secondary">
          Move task
        </SubmitButton>
      </ActionForm>
    </section>
  );
}
