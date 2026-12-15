"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { getSprintTemplateSuggestions, type SprintTemplateSuggestion } from "@/lib/actions/task-catalog";
import { isFailure } from "@/lib/action-result";

/** Sprint names hold 120 characters (createSprint), as do template names. */
const NAME_MAX = 120;
/** Sub-tasks listed in the summary before "+ N more". */
const PREVIEW_ITEMS = 8;

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const sameTemplate = (a: SprintTemplateSuggestion, b: SprintTemplateSuggestion) =>
  a.templateId === b.templateId && a.groupId === b.groupId;
/** A template's sub-tasks become the sprint's tasks; one saved without any gives a single task named after itself. */
const taskCountOf = (t: SprintTemplateSuggestion) => Math.max(t.items.length, 1);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The "Sprint name" of a New sprint form, which doubles as the way to start a sprint from a task template. Typing
 * suggests the project's templates (Settings → Task Templates); picking one names the sprint after it, and each of
 * its sub-tasks becomes a task in the sprint, assigned to that team's Lead. Any other name makes an empty sprint.
 * Typing a template's exact name counts as picking it when only one team has it.
 *
 * Returns the name `field` (for the form's first row), a `summary` of what the template will add (shown under that
 * row, or nothing), and the `taskCount` it adds, for the submit button. The field sends `name` and, with a template,
 * `templateId` + `templateGroupId`. Suggestions are loaded per project; an empty `projectId` offers none.
 */
export function useSprintNameField({ projectId, inputId }: { projectId: string; inputId: string }) {
  const listId = useId();
  // Tagged with the project they were loaded for, so a slow answer for a project switched away from is never used.
  const [loaded, setLoaded] = useState<{ projectId: string; list: SprintTemplateSuggestion[] } | null>(null);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<SprintTemplateSuggestion | null>(null);
  /** "Don't add tasks": keep the name, make an empty sprint. Undone by picking again or changing the name. */
  const [detached, setDetached] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    if (!projectId) return;
    let current = true;
    getSprintTemplateSuggestions(projectId).then((res) => {
      // No suggestions if they can't be loaded; a sprint can still be created by name.
      if (current) setLoaded({ projectId, list: isFailure(res) ? [] : res });
    });
    return () => {
      current = false;
    };
  }, [projectId]);

  const list = useMemo(() => (projectId && loaded?.projectId === projectId ? loaded.list : []), [loaded, projectId]);
  const q = name.trim().toLowerCase();
  // Names that start with what was typed first, then ones that contain it; each team's own order otherwise.
  const matches = useMemo(() => {
    if (!q) return list;
    const hits = list.filter((s) => s.name.toLowerCase().includes(q));
    return [...hits.filter((s) => s.name.toLowerCase().startsWith(q)), ...hits.filter((s) => !s.name.toLowerCase().startsWith(q))];
  }, [list, q]);

  // The template the sprint will be made from, if any. A pick from another project's list no longer counts.
  const exact = list.filter((s) => sameName(s.name, name));
  const pickedHere = picked && list.some((s) => sameTemplate(s, picked)) && sameName(picked.name, name) ? picked : null;
  const template = detached ? null : pickedHere ?? (exact.length === 1 ? exact[0] : null);
  const ambiguous = !detached && !template && exact.length > 1;
  const taskCount = template ? taskCountOf(template) : 0;
  const showList = open && matches.length > 0;

  function pick(s: SprintTemplateSuggestion) {
    setName(s.name);
    setPicked(s);
    setDetached(false);
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (matches.length === 0) return;
      e.preventDefault();
      setOpen(true);
      setActive((i) =>
        e.key === "ArrowDown" ? Math.min(i + 1, matches.length - 1) : Math.max(i - 1, 0),
      );
    } else if (e.key === "Enter" && showList && active >= 0 && matches[active]) {
      // Choosing a suggestion, not submitting the form.
      e.preventDefault();
      pick(matches[active]);
    } else if (e.key === "Escape" && showList) {
      e.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  }

  const field = (
    <div className="relative">
      <input
        id={inputId}
        name="name"
        required
        maxLength={NAME_MAX}
        autoComplete="off"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setDetached(false);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setActive(-1);
          // A template typed in other case or with stray spaces: the sprint takes the template's own spelling.
          if (template && name !== template.name) setName(template.name);
        }}
        onKeyDown={onKeyDown}
        placeholder={list.length > 0 ? "Pick a template or type a name" : "Sprint 1"}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        className="field field-sm w-72 max-w-full"
      />
      {showList && (
        <div className="absolute left-0 top-full z-30 mt-1 w-[26rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-gs-gray/20 bg-white shadow-lg">
          <p className="border-b border-gs-gray/10 bg-gs-light/50 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-gs-gray">
            Templates
          </p>
          <ul id={listId} role="listbox" aria-label="Sprint templates" className="max-h-72 overflow-y-auto py-1">
            {matches.map((s, i) => (
              <li
                key={`${s.groupId}:${s.templateId}`}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                // Keep the focus in the input, so the pick lands before it blurs.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(s)}
                onMouseEnter={() => setActive(i)}
                className={`flex cursor-pointer items-baseline justify-between gap-3 px-3 py-2 text-sm ${
                  i === active ? "bg-gs-light" : ""
                }`}
              >
                <span className="min-w-0 truncate font-medium">{s.name}</span>
                <span className="shrink-0 text-xs text-gs-gray">
                  {s.team} · {plural(taskCountOf(s), "task")}
                </span>
              </li>
            ))}
          </ul>
          {q && exact.length === 0 && (
            <p className="border-t border-gs-gray/10 px-3 py-1.5 text-xs text-gs-gray">
              Or keep &ldquo;{name.trim()}&rdquo; as a new, empty sprint.
            </p>
          )}
        </div>
      )}
      {/* What the form sends for a template: which one, and the team's group its tasks go into. */}
      {template && (
        <>
          <input type="hidden" name="templateId" value={template.templateId} />
          <input type="hidden" name="templateGroupId" value={template.groupId} />
        </>
      )}
    </div>
  );

  let summary: React.ReactNode = null;
  if (template) {
    const shown = template.items.slice(0, PREVIEW_ITEMS);
    const more = template.items.length - shown.length;
    summary = (
      <div className="rounded-lg border border-gs-gray/15 bg-gs-light/40 px-3 py-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="text-sm">
            <span className="font-semibold">{plural(taskCount, "task")}</span> from the {template.team} template, assigned to{" "}
            <span className="font-medium">{template.leadName}</span> and due on the end date.
          </p>
          <button
            type="button"
            onClick={() => setDetached(true)}
            className="text-xs text-gs-gray hover:text-gs-black hover:underline"
          >
            Don&apos;t add tasks
          </button>
        </div>
        {shown.length > 0 && (
          <p className="mt-1 text-xs text-gs-gray">
            {shown.join(" · ")}
            {more > 0 && ` · + ${more} more`}
          </p>
        )}
      </div>
    );
  } else if (ambiguous) {
    summary = (
      <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
        More than one team has a template called &ldquo;{exact[0].name}&rdquo; ({exact.map((s) => s.team).join(", ")}).
        Pick one from the list to add its tasks, or leave it as an empty sprint.
      </p>
    );
  } else if (detached && exact.length > 0) {
    summary = (
      <p className="text-xs text-gs-gray">
        Empty sprint: the template&apos;s tasks won&apos;t be added.{" "}
        <button type="button" onClick={() => setDetached(false)} className="font-medium text-gs-black hover:underline">
          Add them
        </button>
      </p>
    );
  }

  return { field, summary, taskCount };
}
