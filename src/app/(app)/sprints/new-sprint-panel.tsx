"use client";

import { DateInput } from "@/components/date-input";
import { useEffect, useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Select } from "@/components/select";
import { createSprint } from "@/lib/actions/sprints";
import { getSprintTemplateTeams } from "@/lib/actions/task-catalog";
import { isFailure } from "@/lib/action-result";
import type { SprintTemplateTeam } from "@/lib/task-templates";
import { NewSprintTemplates } from "../projects/[id]/catalog-button";

/**
 * "+ New sprint" on the Sprints page: pick the project, name it, set the dates, and tick the team templates that
 * belong in it — all in one step. Only the projects the person can actually create sprints in are offered. The
 * template list follows the chosen project (its Sprint-enabled teams that have templates); none shows when it has
 * none. After it is created the sprint appears in the list below.
 */
export function NewSprintPanel({ projects }: { projects: { id: string; name: string; clientName: string }[] }) {
  const [open, setOpen] = useState(false);
  if (projects.length === 0) return null;

  return (
    <div className="mt-5">
      <div className="flex justify-end">
        <button type="button" onClick={() => setOpen((o) => !o)} className="btn btn-primary btn-sm" aria-expanded={open}>
          {open ? "Cancel" : "+ New sprint"}
        </button>
      </div>

      {open && <NewSprintForm projects={projects} onDone={() => setOpen(false)} />}
    </div>
  );
}

function NewSprintForm({
  projects,
  onDone,
}: {
  projects: { id: string; name: string; clientName: string }[];
  onDone: () => void;
}) {
  const [projectId, setProjectId] = useState(projects.length === 1 ? projects[0].id : "");
  // The chosen project's template teams, tagged with the project they were loaded for, so a slow answer for a
  // project switched away from is never shown.
  const [teams, setTeams] = useState<{ projectId: string; teams: SprintTemplateTeam[] } | null>(null);
  const [templateCount, setTemplateCount] = useState(0);

  useEffect(() => {
    if (!projectId) return;
    let current = true;
    getSprintTemplateTeams(projectId).then((res) => {
      // No templates offered if they can't be loaded; the sprint itself can still be created.
      if (current) setTeams({ projectId, teams: isFailure(res) ? [] : res });
    });
    return () => {
      current = false;
    };
  }, [projectId]);

  const projectTeams = teams?.projectId === projectId ? teams.teams : [];
  const n = templateCount;

  return (
    <ActionForm
      action={(formData: FormData) => createSprint(String(formData.get("projectId") ?? ""), formData)}
      successMessage="Sprint created."
      onSuccess={onDone}
      className="mt-3 flex flex-col gap-4 rounded-xl border border-gs-gray/15 bg-white p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="new-sprint-project" className="text-xs font-medium text-gs-gray">Project</label>
          <Select
            id="new-sprint-project"
            name="projectId"
            required
            defaultValue={projectId}
            onChange={(e) => {
              setProjectId(e.target.value);
              setTemplateCount(0);
            }}
            className="field field-sm min-w-56"
          >
            <option value="" disabled>Select a project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name} · {p.clientName}</option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="new-sprint-name" className="text-xs font-medium text-gs-gray">Sprint name</label>
          <input id="new-sprint-name" name="name" required placeholder="Sprint 1" className="field field-sm" />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="new-sprint-start" className="text-xs font-medium text-gs-gray">Start</label>
          <DateInput id="new-sprint-start" name="startDate" required className="field field-sm" />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="new-sprint-end" className="text-xs font-medium text-gs-gray">End</label>
          <DateInput id="new-sprint-end" name="endDate" required className="field field-sm" />
        </div>
      </div>

      {/* A fresh picker per project: its teams, ticks and filters belong to that project. */}
      {projectTeams.length > 0 && (
        <NewSprintTemplates key={projectId} teams={projectTeams} onCountChange={setTemplateCount} />
      )}

      <div>
        <SubmitButton pendingLabel="Creating…" className="btn btn-dark btn-sm">
          {n > 0 ? `Create sprint & add ${n} ${n === 1 ? "task" : "tasks"}` : "Create sprint"}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
