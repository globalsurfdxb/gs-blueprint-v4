"use client";

import { useMemo, useState, useTransition } from "react";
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

const PRIORITY_STYLE: Record<CatalogTemplate["priority"], string> = {
  URGENT: "bg-gs-red/10 text-gs-red",
  HIGH: "bg-amber-100 text-amber-700",
  MEDIUM: "bg-gs-light text-gs-gray",
  LOW: "bg-gs-light text-gs-gray",
};

type RowState = { selectable: boolean; moves: boolean; note: string };

/** What a template row can do for the chosen target. A template with no open task here is created. One that is
 * already a task here can be ticked when a sprint is chosen, and that task is moved into the sprint (if the viewer
 * may move it and it isn't there already). With no sprint chosen, it stays locked. */
function rowState(t: CatalogTemplate, sprintId: string, sprintName: string, sprintWorkflowEnabled: boolean): RowState {
  if (!t.alreadyAdded) return { selectable: true, moves: false, note: "" };
  if (!sprintWorkflowEnabled) return { selectable: false, moves: false, note: "Already added — open in this group" };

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

/** "+ Add from templates" on a Task Group whose team has Task Templates (Settings → Task Templates), and on a sprint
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
  const [groupId, setGroupId] = useState(initialGroupId);
  const [options, setOptions] = useState<CatalogOptions | null>(null);
  const [loading, startLoad] = useTransition();
  const [submitting, startSubmit] = useTransition();

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [freq, setFreq] = useState("all");
  const [sprintId, setSprintId] = useState(presetSprintId ?? "");

  // Reloaded on every open and every team switch (not cached for the page's life), so "Already added" reflects tasks
  // added since — by this picker or by anyone else.
  function load(targetGroupId: string) {
    startLoad(async () => {
      const res = await getCatalogOptions(targetGroupId);
      if (isFailure(res)) {
        addToast(res.error, "error");
        close();
      } else {
        setOptions(res);
        // Keep the chosen sprint (the preset one on open) while it is still open for this team; otherwise the backlog.
        setSprintId((current) => (current && res.sprints.some((s) => s.id === current) ? current : ""));
      }
    });
  }

  function openModal() {
    setOpen(true);
    load(groupId);
  }

  // Another team's templates: a fresh list, so the ticks and filters start over; the sprint choice carries across.
  function switchTeam(next: string) {
    setGroupId(next);
    setOptions(null);
    setSelected(new Set());
    setQuery("");
    setFreq("all");
    load(next);
  }

  function close() {
    setOpen(false);
    setGroupId(initialGroupId);
    setOptions(null);
    setSelected(new Set());
    setQuery("");
    setFreq("all");
    setSprintId(presetSprintId ?? "");
  }

  const templates = useMemo(() => options?.templates ?? [], [options]);
  const frequencies = useMemo(
    () => Array.from(new Map(templates.map((t) => [t.frequency, t.frequencyLabel])).entries()),
    [templates],
  );

  const q = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      templates.filter(
        (t) =>
          (freq === "all" || t.frequency === freq) &&
          (!q ||
            t.name.toLowerCase().includes(q) ||
            t.category.toLowerCase().includes(q) ||
            (t.instructions ?? "").toLowerCase().includes(q)),
      ),
    [templates, freq, q],
  );

  // Preserve catalog order (category, then sortOrder) while grouping the visible rows.
  const grouped = useMemo(() => {
    const map = new Map<string, CatalogTemplate[]>();
    for (const t of visible) {
      const arr = map.get(t.category) ?? [];
      arr.push(t);
      map.set(t.category, arr);
    }
    return Array.from(map.entries());
  }, [visible]);

  const stateFor = (t: CatalogTemplate, target: string = sprintId) =>
    rowState(
      t,
      target,
      options?.sprints.find((s) => s.id === target)?.name ?? "this sprint",
      !!options?.sprintWorkflowEnabled,
    );

  // What the current selection will do: create new tasks, move existing ones into the sprint, or both.
  const chosen = templates.filter((t) => selected.has(t.id));
  const moveCount = chosen.filter((t) => stateFor(t).moves).length;
  const createCount = chosen.length - moveCount;
  const submitLabel =
    chosen.length === 0
      ? "Add tasks"
      : moveCount === 0
        ? `Add ${createCount} task${createCount === 1 ? "" : "s"}`
        : createCount === 0
          ? `Move ${moveCount} task${moveCount === 1 ? "" : "s"} to sprint`
          : `Add ${createCount} · move ${moveCount}`;

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleCategory(items: CatalogTemplate[], on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const t of items.filter((i) => stateFor(i).selectable)) {
        if (on) next.add(t.id);
        else next.delete(t.id);
      }
      return next;
    });
  }

  // Changing the target can lock rows that were ticked (e.g. back to Backlog: an existing task can't be "moved" there),
  // so drop those from the selection.
  function changeSprint(next: string) {
    setSprintId(next);
    setSelected((prev) => new Set(templates.filter((t) => prev.has(t.id) && stateFor(t, next).selectable).map((t) => t.id)));
  }

  function submit() {
    const ids = chosen.map((t) => t.id);
    if (ids.length === 0) return;
    startSubmit(async () => {
      const res = await addTasksFromCatalog({ groupId, sprintId: sprintId || null, templateIds: ids });
      if (isFailure(res)) {
        addToast(res.error, "error");
      } else {
        const plural = (n: number) => (n === 1 ? "" : "s");
        const done = [
          res.created > 0 ? `added ${res.created} task${plural(res.created)}` : "",
          res.moved > 0 ? `moved ${res.moved} existing task${plural(res.moved)}` : "",
        ]
          .filter(Boolean)
          .join(" and ");
        addToast(
          `${done.charAt(0).toUpperCase()}${done.slice(1)}${sprintId ? " to the sprint" : " to the group"}.` +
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
                    ? "Add tasks from templates"
                    : `Add tasks from ${options?.podName ? `the ${options.podName}` : "the team's"} templates`}
                </h2>
                {teams.length > 1 && (
                  <label className="mt-2 flex items-center gap-2 text-xs font-medium text-gs-gray">
                    Team
                    <select
                      value={groupId}
                      onChange={(e) => switchTeam(e.target.value)}
                      disabled={loading || submitting}
                      className="field field-sm min-w-44 text-sm text-gs-black"
                    >
                      {teams.map((t) => (
                        <option key={t.groupId} value={t.groupId}>
                          {t.team}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <p className="mt-0.5 text-xs text-gs-gray">
                  The team&apos;s standard tasks. Picked tasks are created in{" "}
                  <span className="font-medium">{options?.groupName}</span>
                  {options?.sprintWorkflowEnabled
                    ? " — choose a sprint or leave them in the backlog. With a sprint chosen, templates that are already tasks here move into it."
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
                This team has no templates yet. They are set up in Settings → Task Templates.
              </p>
            )}

            {!loading && options && templates.length > 0 && (
              <>
                <div className="flex flex-wrap items-center gap-2 border-b border-gs-gray/10 px-5 py-3">
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search templates…"
                    className="field field-sm w-full sm:w-56"
                    aria-label="Search templates"
                  />
                  <select
                    value={freq}
                    onChange={(e) => setFreq(e.target.value)}
                    className="field field-sm text-xs"
                    aria-label="Filter by frequency"
                  >
                    <option value="all">All frequencies</option>
                    {frequencies.map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                  {options.sprintWorkflowEnabled && (
                    <select
                      value={sprintId}
                      onChange={(e) => changeSprint(e.target.value)}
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
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
                  {grouped.length === 0 && <p className="py-6 text-sm text-gs-gray">No tasks match your filter.</p>}
                  {grouped.map(([category, items]) => {
                    const addable = items.filter((t) => stateFor(t).selectable);
                    const allOn = addable.length > 0 && addable.every((t) => selected.has(t.id));
                    return (
                      <div key={category} className="mb-4">
                        <label className="flex items-center gap-2 border-b border-gs-gray/10 pb-1 text-sm font-semibold">
                          <input
                            type="checkbox"
                            checked={allOn}
                            disabled={addable.length === 0}
                            onChange={() => toggleCategory(items, !allOn)}
                            className="h-4 w-4 disabled:opacity-40"
                          />
                          {category}
                          <span className="text-xs font-normal text-gs-gray">({items.length})</span>
                        </label>
                        <ul className="mt-1">
                          {items.map((t) => {
                            const st = stateFor(t);
                            return (
                            <li key={t.id}>
                              <label
                                className={`flex items-start gap-3 rounded px-1 py-1.5 ${
                                  st.selectable ? "cursor-pointer hover:bg-gs-light/60" : "cursor-not-allowed opacity-60"
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={st.selectable && selected.has(t.id)}
                                  disabled={!st.selectable}
                                  onChange={() => toggle(t.id)}
                                  className="mt-0.5 h-4 w-4"
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="block text-sm leading-snug">{t.name}</span>
                                  {t.instructions && (
                                    <span className="mt-0.5 block line-clamp-2 text-xs text-gs-gray/90">{t.instructions}</span>
                                  )}
                                  <span className="block text-xs text-gs-gray">
                                    {t.frequencyLabel}
                                    {t.defaultOwnerLabel ? ` · ${t.defaultOwnerLabel}` : ""}
                                    {t.assignToLead && !t.alreadyAdded ? ` · Goes to ${options.leadName}` : ""}
                                    {st.note && (
                                      <>
                                        {" · "}
                                        <span className={st.moves ? "font-medium text-amber-700" : ""}>{st.note}</span>
                                      </>
                                    )}
                                  </span>
                                </span>
                                <span
                                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${PRIORITY_STYLE[t.priority]}`}
                                >
                                  {t.priority}
                                </span>
                              </label>
                            </li>
                            );
                          })}
                        </ul>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-gs-gray/15 bg-gs-light/50 px-5 py-3">
                  <span className="text-xs text-gs-gray">{chosen.length} selected</span>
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
