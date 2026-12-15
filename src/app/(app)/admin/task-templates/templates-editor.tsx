"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { useToast } from "@/components/toast";
import { isFailure } from "@/lib/action-result";
import { cleanItemNames, TEMPLATE_LIMITS } from "@/lib/task-templates";
import {
  createTaskTemplate,
  deleteTaskTemplate,
  moveTaskTemplate,
  setTaskTemplateActive,
  updateTaskTemplate,
} from "@/lib/actions/task-templates";

export type EditorTemplate = {
  id: string;
  /** The main task's name when added (shown as the sprint name). */
  name: string;
  /** Sub-task names, in order. */
  items: string[];
  active: boolean;
  /** Tasks created from it so far (they stay if it is edited or deleted). */
  usedCount: number;
};

const LABEL = "text-xs font-medium text-gs-gray";

let rowSeq = 0;
const nextRowKey = () => `row-${++rowSeq}`;

/**
 * The sub-task list: one text box per sub-task, each submitted as `item` in order. Enter adds a row below,
 * Backspace in an empty row removes it, and pasting several lines (e.g. a spreadsheet column) adds one row per line.
 * Blank rows are ignored when saving.
 */
function SubtaskList({ idPrefix, initial }: { idPrefix: string; initial: string[] }) {
  const [rows, setRows] = useState(() => (initial.length > 0 ? initial : [""]).map((name) => ({ key: nextRowKey(), name })));
  const inputs = useRef(new Map<string, HTMLInputElement>());
  // Counted as saving counts them: blank rows and repeats (ignoring case) don't count.
  const filled = cleanItemNames(rows.map((r) => r.name)).length;
  const full = rows.length >= TEMPLATE_LIMITS.items;

  function focus(key: string) {
    requestAnimationFrame(() => inputs.current.get(key)?.focus());
  }
  function update(key: string, name: string) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, name } : r)));
  }
  function insertAfter(index: number, names: string[]) {
    const added = names.slice(0, TEMPLATE_LIMITS.items - rows.length).map((name) => ({ key: nextRowKey(), name }));
    if (added.length === 0) return;
    setRows((prev) => [...prev.slice(0, index + 1), ...added, ...prev.slice(index + 1)]);
    focus(added[added.length - 1].key);
  }
  function remove(index: number) {
    if (rows.length === 1) {
      update(rows[0].key, "");
      focus(rows[0].key);
      return;
    }
    // Focus moves to the row above (or below, when removing the first).
    const target = rows[index - 1] ?? rows[index + 1];
    setRows((prev) => prev.filter((_, i) => i !== index));
    focus(target.key);
  }
  function move(index: number, by: -1 | 1) {
    const j = index + by;
    if (j < 0 || j >= rows.length) return;
    setRows((prev) => {
      const next = [...prev];
      [next[index], next[j]] = [next[j], next[index]];
      return next;
    });
  }

  const ROW_BUTTON =
    "rounded px-1.5 py-1 text-xs font-medium text-gs-gray hover:bg-gs-light hover:text-gs-black disabled:cursor-not-allowed disabled:opacity-30";

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={`${idPrefix}-item-0`} className={LABEL}>Sub-tasks</label>
        <span className="text-xs text-gs-gray">
          {filled} sub-task{filled === 1 ? "" : "s"} · Enter adds a row, or paste a list
        </span>
      </div>
      <ol className="flex flex-col gap-1.5">
        {rows.map((r, i) => (
          <li key={r.key} className="group flex items-center gap-1.5">
            <span className="w-5 shrink-0 text-right text-xs tabular-nums text-gs-gray">{i + 1}.</span>
            <input
              ref={(el) => {
                if (el) inputs.current.set(r.key, el);
                else inputs.current.delete(r.key);
              }}
              id={`${idPrefix}-item-${i}`}
              name="item"
              value={r.name}
              maxLength={TEMPLATE_LIMITS.item}
              onChange={(e) => update(r.key, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault(); // never submits the form
                  if (!full) insertAfter(i, [""]);
                } else if (e.key === "Backspace" && r.name === "" && rows.length > 1) {
                  e.preventDefault();
                  remove(i);
                }
              }}
              onPaste={(e) => {
                const lines = e.clipboardData
                  .getData("text")
                  .split(/\r?\n/)
                  .map((l) => l.trim())
                  .filter(Boolean);
                if (lines.length < 2) return; // a single line pastes normally
                e.preventDefault();
                if (r.name.trim() === "") {
                  update(r.key, lines[0]);
                  insertAfter(i, lines.slice(1));
                } else {
                  insertAfter(i, lines);
                }
              }}
              placeholder={i === 0 ? "e.g. Keyword research" : `Sub-task ${i + 1}`}
              aria-label={`Sub-task ${i + 1}`}
              autoComplete="off"
              className="field field-sm min-w-0 flex-1"
            />
            <span className="flex shrink-0 items-center">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move sub-task ${i + 1} up`} className={ROW_BUTTON}>
                ↑
              </button>
              <button
                type="button"
                onClick={() => move(i, 1)}
                disabled={i === rows.length - 1}
                aria-label={`Move sub-task ${i + 1} down`}
                className={ROW_BUTTON}
              >
                ↓
              </button>
              <button type="button" onClick={() => remove(i)} aria-label={`Remove sub-task ${i + 1}`} className={ROW_BUTTON}>
                ✕
              </button>
            </span>
          </li>
        ))}
      </ol>
      <div className="flex items-center gap-3 pl-6">
        <button
          type="button"
          onClick={() => insertAfter(rows.length - 1, [""])}
          disabled={full}
          className="text-xs font-medium text-gs-red hover:underline disabled:cursor-not-allowed disabled:text-gs-gray disabled:no-underline"
        >
          + Add sub-task
        </button>
        {full && <span className="text-xs text-gs-gray">At most {TEMPLATE_LIMITS.items} sub-tasks.</span>}
      </div>
    </div>
  );
}

/** The fields of the add and edit forms: the sprint name and its sub-tasks. */
function TemplateFields({
  defaults,
  idPrefix,
}: {
  defaults: Partial<Pick<EditorTemplate, "name" | "items">>;
  idPrefix: string;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor={`${idPrefix}-name`} className={LABEL}>Sprint name</label>
        <input
          id={`${idPrefix}-name`}
          name="name"
          required
          maxLength={TEMPLATE_LIMITS.name}
          defaultValue={defaults.name ?? ""}
          placeholder="e.g. Monthly SEO sprint"
          className="field field-sm"
          autoComplete="off"
          autoFocus
        />
        <p className="text-xs text-gs-gray">Added to a project as one task with this name, with the sub-tasks below inside it.</p>
      </div>
      <SubtaskList idPrefix={idPrefix} initial={defaults.items ?? []} />
    </div>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 20 20"
      className={`h-4 w-4 shrink-0 text-gs-gray transition-transform ${open ? "rotate-90" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m8 5 5 5-5 5" />
    </svg>
  );
}

const ASSIGN_NOTE = "The task and every sub-task go to the group's Lead, who hands them out.";

export function TemplatesEditor({
  podId,
  teamName,
  templates,
}: {
  podId: string;
  teamName: string;
  templates: EditorTemplate[];
}) {
  const { addToast } = useToast();
  const [, startTransition] = useTransition();
  // Rows with a change in flight. Only THAT row is locked, so hiding or moving several in quick
  // succession never has a click ignored while an earlier one is still saving.
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  // Bumped after each template is added, so the form starts empty for the next one.
  const [addKey, setAddKey] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  const hiddenCount = templates.filter((t) => !t.active).length;
  const subtaskCount = templates.reduce((n, t) => n + t.items.length, 0);

  const q = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      q
        ? templates.filter((t) =>
            [t.name, ...t.items].some((s) => s.toLowerCase().includes(q)),
          )
        : templates,
    [templates, q],
  );
  const allExpanded = templates.length > 0 && templates.every((t) => expanded.has(t.id));

  function run(rowId: string, fn: () => Promise<unknown>, done?: string) {
    setBusy((prev) => new Set(prev).add(rowId));
    startTransition(async () => {
      try {
        const res = await fn();
        if (isFailure(res)) addToast(res.error, "error");
        else if (done) addToast(done, "success");
      } catch {
        addToast("Something went wrong. Please try again.", "error");
      } finally {
        setBusy((prev) => {
          const next = new Set(prev);
          next.delete(rowId);
          return next;
        });
      }
    });
  }

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const addTemplate = createTaskTemplate.bind(null, podId);
  const ACTION =
    "rounded px-1.5 py-0.5 font-medium text-gs-gray hover:bg-gs-light hover:text-gs-black disabled:cursor-not-allowed disabled:opacity-30";

  return (
    <div className="mt-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          {templates.length > 0 && (
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search templates and sub-tasks…"
              aria-label="Search templates"
              className="field field-sm w-full sm:w-72"
            />
          )}
          <p className="text-xs text-gs-gray">
            {templates.length} {templates.length === 1 ? "template" : "templates"}
            {subtaskCount > 0 && ` · ${subtaskCount} sub-task${subtaskCount === 1 ? "" : "s"}`}
            {hiddenCount > 0 && ` · ${hiddenCount} hidden`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {templates.length > 1 && !q && (
            <button
              type="button"
              onClick={() => setExpanded(allExpanded ? new Set() : new Set(templates.map((t) => t.id)))}
              className="btn btn-secondary btn-sm"
            >
              {allExpanded ? "Collapse all" : "Expand all"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="btn btn-primary btn-sm"
            aria-expanded={adding}
          >
            + Add template
          </button>
        </div>
      </div>

      {/* Add */}
      {adding && (
        <ActionForm
          key={addKey}
          action={addTemplate}
          successMessage="Template added."
          onSuccess={() => setAddKey((k) => k + 1)}
          className="mt-3 rounded-xl border border-gs-gray/20 bg-white p-4 shadow-sm"
        >
          <p className="mb-3 text-sm font-semibold">New template for {teamName}</p>
          <TemplateFields defaults={{}} idPrefix={`new-${addKey}`} />
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <SubmitButton pendingLabel="Adding…" className="btn btn-primary btn-sm">Add template</SubmitButton>
            <button type="button" onClick={() => setAdding(false)} className="btn btn-secondary btn-sm">Close</button>
            <span className="text-xs text-gs-gray">{ASSIGN_NOTE}</span>
          </div>
        </ActionForm>
      )}

      {/* Empty states */}
      {templates.length === 0 && !adding && (
        <div className="mt-4 rounded-xl border border-dashed border-gs-gray/30 bg-white p-8 text-center">
          <p className="text-sm font-medium">No templates for {teamName} yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-gs-gray">
            A template is a sprint&apos;s worth of work: give it a name such as “Monthly SEO sprint” and list its
            sub-tasks. Adding it to a project creates the task and its sub-tasks in one go, assigned to the group&apos;s
            Lead.
          </p>
        </div>
      )}
      {templates.length > 0 && visible.length === 0 && (
        <p className="mt-4 rounded-xl border border-gs-gray/15 bg-white p-6 text-sm text-gs-gray">No templates match “{query}”.</p>
      )}

      {/* Templates */}
      {visible.length > 0 && (
        <ul className="mt-4 overflow-hidden rounded-xl border border-gs-gray/15 bg-white shadow-sm">
          {visible.map((t, n) => {
            const index = templates.findIndex((a) => a.id === t.id);
            const rowBusy = busy.has(t.id);
            const open = !!q || expanded.has(t.id);
            const border = n > 0 ? "border-t border-gs-gray/10" : "";

            if (editingId === t.id) {
              return (
                <li key={t.id} className={`${border} bg-gs-light/40 px-4 py-3`}>
                  <ActionForm
                    action={updateTaskTemplate.bind(null, t.id)}
                    successMessage="Template saved."
                    onSuccess={() => setEditingId(null)}
                  >
                    <TemplateFields defaults={t} idPrefix={`edit-${t.id}`} />
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <SubmitButton pendingLabel="Saving…" className="btn btn-primary btn-sm">Save</SubmitButton>
                      <button type="button" onClick={() => setEditingId(null)} className="btn btn-secondary btn-sm">
                        Cancel
                      </button>
                      <span className="text-xs text-gs-gray">
                        {t.usedCount > 0
                          ? `Changes apply to tasks added from now on; the ${t.usedCount} already created stay as they are.`
                          : ASSIGN_NOTE}
                      </span>
                    </div>
                  </ActionForm>
                </li>
              );
            }

            return (
              <li
                key={t.id}
                aria-busy={rowBusy}
                className={`${border} transition-opacity ${t.active ? "" : "bg-gs-light/40"} ${rowBusy ? "opacity-50" : ""}`}
              >
                <div className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 py-2.5 sm:flex-nowrap">
                  <button
                    type="button"
                    onClick={() => toggle(t.id)}
                    aria-expanded={open}
                    disabled={!!q}
                    className={`flex min-w-0 flex-1 basis-60 items-start gap-2 text-left ${t.active ? "" : "opacity-60"}`}
                  >
                    <span className="mt-0.5">
                      <Chevron open={open} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium leading-snug">
                        {t.name}
                        {!t.active && (
                          <span className="ml-2 rounded-full border border-gs-gray/30 px-1.5 py-px text-[10px] font-semibold uppercase text-gs-gray">
                            Hidden
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block text-xs text-gs-gray">
                        {t.items.length} sub-task{t.items.length === 1 ? "" : "s"}
                        {t.usedCount > 0 && ` · Used ${t.usedCount}×`}
                      </span>
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-1 text-xs">
                    <button
                      type="button"
                      title="Move up"
                      aria-label={`Move ${t.name} up`}
                      disabled={rowBusy || !!q || index === 0}
                      onClick={() => run(t.id, () => moveTaskTemplate(t.id, "up"))}
                      className={ACTION}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      title="Move down"
                      aria-label={`Move ${t.name} down`}
                      disabled={rowBusy || !!q || index === templates.length - 1}
                      onClick={() => run(t.id, () => moveTaskTemplate(t.id, "down"))}
                      className={ACTION}
                    >
                      ↓
                    </button>
                    <button type="button" disabled={rowBusy} onClick={() => setEditingId(t.id)} className={ACTION}>
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={rowBusy}
                      onClick={() =>
                        run(
                          t.id,
                          () => setTaskTemplateActive(t.id, !t.active),
                          t.active ? `Hidden: “${t.name}” no longer shows when adding tasks.` : `“${t.name}” is shown again.`,
                        )
                      }
                      className={ACTION}
                    >
                      {t.active ? "Hide" : "Show"}
                    </button>
                    <button
                      type="button"
                      disabled={rowBusy}
                      onClick={() => {
                        const note =
                          t.usedCount > 0
                            ? t.usedCount === 1
                              ? "\n\nThe task already created from it stays as it is."
                              : `\n\nThe ${t.usedCount} tasks already created from it stay as they are.`
                            : "";
                        if (window.confirm(`Delete the template “${t.name}” and its ${t.items.length} sub-tasks?${note}`)) {
                          run(t.id, () => deleteTaskTemplate(t.id), "Template deleted.");
                        }
                      }}
                      className="rounded px-1.5 py-0.5 font-medium text-gs-red hover:bg-gs-red/5 disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      Delete
                    </button>
                  </div>
                </div>
                {open && (
                  <ol className="list-decimal pb-3 pl-14 pr-4 text-sm marker:text-xs marker:text-gs-gray">
                    {t.items.map((item, i) => (
                      <li
                        key={`${i}:${item}`}
                        className={`py-0.5 ${q && item.toLowerCase().includes(q) ? "font-medium text-gs-black" : "text-gs-black/80"}`}
                      >
                        {item}
                      </li>
                    ))}
                    {t.items.length === 0 && <li className="list-none text-xs text-gs-gray">No sub-tasks — edit to add some.</li>}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
