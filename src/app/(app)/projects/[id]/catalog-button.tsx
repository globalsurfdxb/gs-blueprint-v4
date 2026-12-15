"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/toast";
import { isFailure } from "@/lib/action-result";
import {
  getCatalogOptions,
  addTasksFromCatalog,
  type CatalogOptions,
  type CatalogTemplate,
} from "@/lib/actions/task-catalog";
import type { SprintTemplateTeam } from "@/lib/task-templates";

type RowState = { selectable: boolean; moves: boolean; note: string };

/** What a template row can do for the chosen target. A template with no open task here is created. One that is
 * already a task here can be ticked when a sprint is chosen, and that task is moved into the sprint (if the viewer
 * may move it and it isn't there already). With no sprint chosen, it stays locked. */
function rowState(t: CatalogTemplate, sprintId: string, sprintName: string, sprintWorkflowEnabled: boolean): RowState {
  if (!t.alreadyAdded) return { selectable: true, moves: false, note: "" };
  if (!sprintWorkflowEnabled) return { selectable: false, moves: false, note: "Already an open task in this group" };

  const where = Array.from(
    new Set(t.existing.map((e) => (e.sprintName ? `in ${e.sprintName}${e.sprintCompleted ? " (completed)" : ""}` : "in backlog"))),
  ).join(", ");
  const movable = t.existing.filter((e) => e.canMove && e.sprintId !== sprintId);

  if (!sprintId) {
    return {
      selectable: false,
      moves: false,
      note: `Already a task ${where}${t.existing.some((e) => e.canMove) ? " — choose a sprint to move it" : ""}`,
    };
  }
  if (movable.length > 0) return { selectable: true, moves: true, note: `Already a task ${where} — will move to ${sprintName}` };
  if (t.existing.every((e) => e.sprintId === sprintId)) return { selectable: false, moves: false, note: "Already in this sprint" };
  return { selectable: false, moves: false, note: `Already a task ${where} — you can't move it` };
}

/**
 * The state behind the templates picker (CatalogButton): which team's templates are loaded, the search, the
 * target sprint, and the ticked templates. Templates are loaded from the server on demand and again on every team
 * switch, so "Already added" reflects tasks added since by anyone.
 */
function useTemplatePicker({
  initialGroupId,
  presetSprintId,
  onLoadError,
}: {
  initialGroupId: string;
  presetSprintId?: string;
  onLoadError: (message: string) => void;
}) {
  const [groupId, setGroupId] = useState(initialGroupId);
  const [options, setOptions] = useState<CatalogOptions | null>(null);
  const [loading, startLoad] = useTransition();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [sprintId, setSprintId] = useState(presetSprintId ?? "");
  // The team asked for last: a slow answer for a team switched away from is ignored.
  const wanted = useRef(initialGroupId);

  function fetchOptions(target: string) {
    wanted.current = target;
    startLoad(async () => {
      const res = await getCatalogOptions(target);
      if (wanted.current !== target) return;
      if (isFailure(res)) {
        onLoadError(res.error);
        return;
      }
      setOptions(res);
      // Keep the chosen sprint (the preset one at first) while it is still open for this team; otherwise the backlog.
      setSprintId((current) => (current && res.sprints.some((s) => s.id === current) ? current : ""));
    });
  }

  // Another team's templates: a fresh list, so the ticks and filters start over; the sprint choice carries across.
  function switchTeam(next: string) {
    setGroupId(next);
    setOptions(null);
    setSelected(new Set());
    setQuery("");
    fetchOptions(next);
  }

  function reset() {
    wanted.current = initialGroupId;
    setGroupId(initialGroupId);
    setOptions(null);
    setSelected(new Set());
    setQuery("");
    setSprintId(presetSprintId ?? "");
  }

  const templates = useMemo(() => options?.templates ?? [], [options]);
  const q = query.trim().toLowerCase();
  // Matches the template's name or any of its sub-tasks. Catalog order is kept.
  const visible = useMemo(
    () =>
      q
        ? templates.filter((t) => t.name.toLowerCase().includes(q) || t.items.some((i) => i.toLowerCase().includes(q)))
        : templates,
    [templates, q],
  );

  const stateFor = (t: CatalogTemplate, target: string = sprintId) =>
    rowState(
      t,
      target,
      options?.sprints.find((s) => s.id === target)?.name ?? "this sprint",
      !!options?.sprintWorkflowEnabled,
    );

  const chosen = templates.filter((t) => selected.has(t.id) && stateFor(t).selectable);
  const moveCount = chosen.filter((t) => stateFor(t).moves).length;

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }
  // Changing the target can lock rows that were ticked (e.g. back to Backlog: an existing task can't be "moved" there),
  // so drop those from the selection.
  function changeSprint(next: string) {
    setSprintId(next);
    setSelected(new Set(templates.filter((t) => selected.has(t.id) && stateFor(t, next).selectable).map((t) => t.id)));
  }

  return {
    groupId,
    options,
    loading,
    templates,
    visible,
    query,
    setQuery,
    sprintId,
    selected,
    chosen,
    moveCount,
    stateFor,
    fetchOptions,
    switchTeam,
    reset,
    toggle,
    changeSprint,
  };
}
type TemplatePicker = ReturnType<typeof useTemplatePicker>;

/** The search box (plus any extra controls, e.g. the pop-up's sprint choice). */
function TemplateFilters({ picker, children }: { picker: TemplatePicker; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="search"
        value={picker.query}
        onChange={(e) => picker.setQuery(e.target.value)}
        onKeyDown={(e) => {
          // Inside a form, Enter in the search box must not submit it.
          if (e.key === "Enter") e.preventDefault();
        }}
        placeholder="Search templates and sub-tasks…"
        className="field field-sm w-full sm:w-72"
        aria-label="Search templates"
      />
      {children}
    </div>
  );
}

/** The templates, each with its checkbox, its sub-tasks, and what ticking it will do. */
function TemplateRows({ picker }: { picker: TemplatePicker }) {
  const { visible, selected, stateFor, toggle } = picker;
  if (visible.length === 0) return <p className="py-6 text-sm text-gs-gray">No templates match your filter.</p>;
  return (
    <ul className="flex flex-col gap-1">
      {visible.map((t) => {
        const st = stateFor(t);
        const on = st.selectable && selected.has(t.id);
        return (
          <li key={t.id}>
            <label
              className={`flex items-start gap-3 rounded-lg border px-3 py-2 ${
                on ? "border-gs-red/40 bg-gs-red/[0.03]" : "border-transparent"
              } ${st.selectable ? "cursor-pointer hover:bg-gs-light/60" : "cursor-not-allowed opacity-60"}`}
            >
              <input
                type="checkbox"
                checked={on}
                disabled={!st.selectable}
                onChange={() => toggle(t.id)}
                className="mt-0.5 h-4 w-4"
              />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-sm font-medium leading-snug">{t.name}</span>
                  <span className="text-xs text-gs-gray">
                    {t.items.length} sub-task{t.items.length === 1 ? "" : "s"}
                  </span>
                </span>
                {t.items.length > 0 && (
                  <span className="mt-0.5 block line-clamp-2 text-xs text-gs-gray/90">{t.items.join(" · ")}</span>
                )}
                {st.note && (
                  <span className={`mt-0.5 block text-xs ${st.moves ? "font-medium text-amber-700" : "text-gs-gray"}`}>{st.note}</span>
                )}
              </span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

/** The Team choice shown when several teams' templates are on offer. */
function TeamSelect({ teams, picker, disabled }: { teams: SprintTemplateTeam[]; picker: TemplatePicker; disabled?: boolean }) {
  if (teams.length < 2) return null;
  return (
    <label className="flex items-center gap-2 text-xs font-medium text-gs-gray">
      Team
      <select
        value={picker.groupId}
        onChange={(e) => picker.switchTeam(e.target.value)}
        disabled={picker.loading || disabled}
        className="field field-sm min-w-44 text-sm text-gs-black"
      >
        {teams.map((t) => (
          <option key={t.groupId} value={t.groupId}>
            {t.team}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A sprint's single "+ Add from templates" button, however many teams have templates: named after the team when
 * there is only one, and offering a Team choice inside the picker when there are several. Renders nothing when no
 * team qualifies. Used on a sprint's board and on its expanded row on the Sprints page. */
export function SprintTemplatesButton({ teams, sprintId }: { teams: SprintTemplateTeam[]; sprintId: string }) {
  if (teams.length === 0) return null;
  return (
    <CatalogButton
      groupId={teams[0].groupId}
      teams={teams}
      sprintId={sprintId}
      label={teams.length === 1 ? `+ Add from ${teams[0].team} templates` : "+ Add from templates"}
    />
  );
}

/** "+ Add from templates" on a Task Group whose team has Task Templates (Settings → Sprint Templates), and on a sprint
 * (see SprintTemplatesButton). Opens a picker of the team's templates; the chosen ones are bulk-created into the
 * group (optionally into a sprint — preselected when opened from a sprint). Loads the templates when opened, so it
 * never weighs on the page. */
export function CatalogButton({
  groupId: initialGroupId,
  teams = [],
  sprintId: presetSprintId,
  label = "+ Add from templates",
}: {
  /** The group the tasks go into (with `teams`, the one chosen to start with). */
  groupId: string;
  /** Several teams behind one button: the picker shows a Team choice, and switching loads that team's templates. */
  teams?: SprintTemplateTeam[];
  /** Opened from a sprint: that sprint is chosen to start with. */
  sprintId?: string;
  label?: string;
}) {
  const router = useRouter();
  const { addToast } = useToast();
  const [open, setOpen] = useState(false);
  const [submitting, startSubmit] = useTransition();
  const picker = useTemplatePicker({
    initialGroupId,
    presetSprintId,
    onLoadError: (message) => {
      addToast(message, "error");
      close();
    },
  });
  const { options, loading, templates, chosen, moveCount, sprintId, stateFor } = picker;
  const createCount = chosen.length - moveCount;

  function openModal() {
    setOpen(true);
    picker.fetchOptions(initialGroupId);
  }

  function close() {
    setOpen(false);
    picker.reset();
  }

  // What the current selection will do: add new tasks (with their sub-tasks), move existing ones into the sprint, or both.
  const subtaskCount = chosen.filter((t) => !stateFor(t).moves).reduce((n, t) => n + t.items.length, 0);
  const submitLabel =
    chosen.length === 0
      ? "Add templates"
      : moveCount === 0
        ? `Add ${createCount} template${createCount === 1 ? "" : "s"}`
        : createCount === 0
          ? `Move ${moveCount} task${moveCount === 1 ? "" : "s"} to sprint`
          : `Add ${createCount} · move ${moveCount}`;

  function submit() {
    const ids = chosen.map((t) => t.id);
    if (ids.length === 0) return;
    startSubmit(async () => {
      const res = await addTasksFromCatalog({ groupId: picker.groupId, sprintId: sprintId || null, templateIds: ids });
      if (isFailure(res)) {
        addToast(res.error, "error");
      } else {
        const plural = (n: number) => (n === 1 ? "" : "s");
        const done = [
          res.created > 0
            ? `added ${res.created} task${plural(res.created)}${res.subtasks > 0 ? ` with ${res.subtasks} sub-task${plural(res.subtasks)}` : ""}`
            : "",
          res.moved > 0 ? `moved ${res.moved} existing task${plural(res.moved)}` : "",
        ]
          .filter(Boolean)
          .join(" and ");
        addToast(
          `${done.charAt(0).toUpperCase()}${done.slice(1)}${sprintId ? " to the sprint" : " to the group"}` +
            (res.created > 0 ? `, assigned to ${res.leadName}.` : ".") +
            (res.skipped > 0
              ? ` ${res.skipped} skipped — ${sprintId ? "already in this sprint or not yours to move" : "already open in this group"}.`
              : ""),
          "success",
        );
        close();
        router.refresh();
        // Panels that load their own data (the Sprints page's expanded rows) listen for this to reload.
        window.dispatchEvent(new Event("gs:task-created"));
      }
    });
  }

  return (
    <>
      <button type="button" onClick={openModal} className="btn btn-secondary btn-sm">
        {label}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/40" onClick={close} aria-hidden />
          <div className="relative z-10 flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-gs-gray/15 px-5 py-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold">
                  {teams.length > 1
                    ? "Add from templates"
                    : `Add from ${options?.podName ? `the ${options.podName}` : "the team's"} templates`}
                </h2>
                {teams.length > 1 && (
                  <div className="mt-2">
                    <TeamSelect teams={teams} picker={picker} disabled={submitting} />
                  </div>
                )}
                <p className="mt-0.5 text-xs text-gs-gray">
                  Each picked template becomes a task with its sub-tasks in{" "}
                  <span className="font-medium">{options?.groupName}</span>, assigned to{" "}
                  <span className="font-medium">{options?.leadName}</span>
                  {options?.sprintWorkflowEnabled
                    ? ". Choose a sprint or leave them in the backlog; with a sprint chosen, templates that are already tasks here move into it."
                    : "."}
                </p>
              </div>
              <button type="button" onClick={close} aria-label="Close" className="text-gs-gray hover:text-gs-black">
                ✕
              </button>
            </div>

            {loading && <p className="px-5 py-8 text-sm text-gs-gray">Loading templates…</p>}

            {!loading && options && templates.length === 0 && (
              <p className="px-5 py-8 text-sm text-gs-gray">
                This team has no templates yet. They are set up in Settings → Sprint Templates.
              </p>
            )}

            {!loading && options && templates.length > 0 && (
              <>
                <div className="border-b border-gs-gray/10 px-5 py-3">
                  <TemplateFilters picker={picker}>
                    {options.sprintWorkflowEnabled && (
                      <select
                        value={sprintId}
                        onChange={(e) => picker.changeSprint(e.target.value)}
                        className="field field-sm text-xs"
                        aria-label="Target sprint"
                      >
                        <option value="">No sprint (Backlog)</option>
                        {options.sprints.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.status.toLowerCase()})
                          </option>
                        ))}
                      </select>
                    )}
                  </TemplateFilters>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
                  <TemplateRows picker={picker} />
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-gs-gray/15 bg-gs-light/50 px-5 py-3">
                  <span className="text-xs text-gs-gray">
                    {chosen.length} selected
                    {subtaskCount > 0 ? ` · ${createCount + subtaskCount} tasks in all, with sub-tasks` : ""}
                  </span>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={close} className="btn btn-secondary btn-sm">
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={submit}
                      disabled={chosen.length === 0 || submitting}
                      className="btn btn-primary btn-sm disabled:opacity-50"
                    >
                      {submitting ? "Saving…" : submitLabel}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
