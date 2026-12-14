"use client";

import { useMemo, useState, useTransition } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Select } from "@/components/select";
import { useToast } from "@/components/toast";
import { isFailure } from "@/lib/action-result";
import {
  FREQUENCY_LABEL,
  FREQUENCY_VALUES,
  PRIORITY_LABEL,
  PRIORITY_VALUES,
  TEMPLATE_LIMITS,
} from "@/lib/task-templates";
import {
  createTaskTemplate,
  createTaskTemplatesBulk,
  deleteTaskTemplate,
  moveTaskTemplate,
  renameTaskTemplateCategory,
  setTaskTemplateActive,
  updateTaskTemplate,
} from "@/lib/actions/task-templates";

export type EditorTemplate = {
  id: string;
  category: string;
  name: string;
  frequency: (typeof FREQUENCY_VALUES)[number];
  priority: (typeof PRIORITY_VALUES)[number];
  defaultOwnerLabel: string | null;
  assignToLead: boolean;
  instructions: string | null;
  active: boolean;
  /** Tasks created from it so far (they stay if it is edited or deleted). */
  usedCount: number;
};

const PRIORITY_STYLE: Record<EditorTemplate["priority"], string> = {
  URGENT: "bg-gs-red/10 text-gs-red",
  HIGH: "bg-amber-100 text-amber-700",
  MEDIUM: "bg-gs-light text-gs-gray",
  LOW: "bg-gs-light text-gs-gray",
};

const LABEL = "text-xs font-medium text-gs-gray";
const COLLAPSE_ABOVE = 40; // a team with more templates than this starts with its categories folded

type Defaults = Partial<Omit<EditorTemplate, "id" | "active" | "usedCount">>;

const NEW_VALUE = "__new__";

/**
 * Pick from the team's existing values, or type a new one: a dropdown (searchable once there are a
 * few) whose last option switches to a text box. With nothing to pick from yet it starts on the text
 * box. Exactly one control carries `name`, so the form always submits a single value. Used for the
 * category (required) and the suggested owner (optional, with a "None" choice).
 */
function PickOrTypeField({
  id,
  name,
  label,
  newLabel,
  addLabel,
  choosePrompt,
  noneLabel,
  placeholder,
  maxLength,
  options,
  defaultValue,
}: {
  id: string;
  name: string;
  label: string;
  /** Label over the text box when typing a new value, e.g. "New category". */
  newLabel: string;
  /** The dropdown's last option, e.g. "+ New category…". */
  addLabel: string;
  /** Required field: the empty prompt, e.g. "Choose a category…". */
  choosePrompt?: string;
  /** Optional field: the "nothing" choice, e.g. "None". */
  noneLabel?: string;
  placeholder: string;
  maxLength: number;
  options: string[];
  defaultValue: string;
}) {
  const required = !noneLabel;
  const startsNew = options.length === 0 || (defaultValue !== "" && !options.includes(defaultValue));
  const [isNew, setIsNew] = useState(startsNew);
  const [picked, setPicked] = useState(startsNew ? "" : defaultValue);

  if (isNew) {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor={id} className={LABEL}>{options.length > 0 ? newLabel : label}</label>
          {options.length > 0 && (
            <button
              type="button"
              onClick={() => setIsNew(false)}
              className="text-xs font-medium text-gs-gray hover:text-gs-black hover:underline"
            >
              Pick from the list
            </button>
          )}
        </div>
        <input
          id={id}
          name={name}
          required={required}
          maxLength={maxLength}
          defaultValue={startsNew ? defaultValue : ""}
          placeholder={placeholder}
          className="field field-sm"
          autoComplete="off"
          autoFocus={!startsNew}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <Select
        id={id}
        name={name}
        required={required}
        value={picked}
        onChange={(e) => {
          if (e.target.value === NEW_VALUE) setIsNew(true);
          else setPicked(e.target.value);
        }}
        className="field field-sm w-full"
      >
        {required ? (
          <option value="" disabled>{choosePrompt}</option>
        ) : (
          <option value="">{noneLabel}</option>
        )}
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
        <option value={NEW_VALUE}>{addLabel}</option>
      </Select>
    </div>
  );
}

/** The fields every template form shares. `withName` adds the task name and instructions. */
function TemplateFields({
  defaults,
  categories,
  owners,
  idPrefix,
  withName = true,
}: {
  defaults: Defaults;
  categories: string[];
  owners: string[];
  idPrefix: string;
  withName?: boolean;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {withName && (
        <div className="flex flex-col gap-1 sm:col-span-2">
          <label htmlFor={`${idPrefix}-name`} className={LABEL}>Task name</label>
          <input
            id={`${idPrefix}-name`}
            name="name"
            required
            maxLength={TEMPLATE_LIMITS.name}
            defaultValue={defaults.name ?? ""}
            placeholder="e.g. Monthly performance report"
            className="field field-sm"
            autoFocus
          />
        </div>
      )}
      {/* Remounts when the category list changes, so a category just created becomes a pickable choice. */}
      <PickOrTypeField
        key={`${categories.length}:${defaults.category ?? ""}`}
        id={`${idPrefix}-category`}
        name="category"
        label="Category"
        newLabel="New category"
        addLabel="+ New category…"
        choosePrompt="Choose a category…"
        placeholder="e.g. Monthly reporting"
        maxLength={TEMPLATE_LIMITS.category}
        options={categories}
        defaultValue={defaults.category ?? ""}
      />
      <PickOrTypeField
        key={`owner:${owners.length}:${defaults.defaultOwnerLabel ?? ""}`}
        id={`${idPrefix}-owner`}
        name="defaultOwnerLabel"
        label="Suggested owner (optional)"
        newLabel="Suggested owner (optional)"
        addLabel="+ Someone else…"
        noneLabel="None"
        placeholder="e.g. Content Writer — a label, not a person"
        maxLength={TEMPLATE_LIMITS.owner}
        options={owners}
        defaultValue={defaults.defaultOwnerLabel ?? ""}
      />
      <div className="flex flex-col gap-1">
        <label htmlFor={`${idPrefix}-frequency`} className={LABEL}>How often</label>
        <Select
          id={`${idPrefix}-frequency`}
          name="frequency"
          required
          defaultValue={defaults.frequency ?? "MONTHLY"}
          className="field field-sm w-full"
        >
          {FREQUENCY_VALUES.map((f) => (
            <option key={f} value={f}>{FREQUENCY_LABEL[f]}</option>
          ))}
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${idPrefix}-priority`} className={LABEL}>Priority</label>
        <Select
          id={`${idPrefix}-priority`}
          name="priority"
          defaultValue={defaults.priority ?? "MEDIUM"}
          className="field field-sm w-full"
        >
          {PRIORITY_VALUES.map((p) => (
            <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>
          ))}
        </Select>
      </div>
      <label className="flex items-start gap-2 text-sm sm:col-span-2">
        <input type="checkbox" name="assignToLead" defaultChecked={defaults.assignToLead ?? false} className="mt-0.5 h-4 w-4" />
        <span>
          Assign to the group&apos;s Lead when added
          <span className="block text-xs text-gs-gray">Otherwise the task arrives unassigned, for the Lead to allocate.</span>
        </span>
      </label>
      {withName && (
        <div className="flex flex-col gap-1 sm:col-span-2">
          <label htmlFor={`${idPrefix}-instructions`} className={LABEL}>Instructions (optional)</label>
          <textarea
            id={`${idPrefix}-instructions`}
            name="instructions"
            rows={3}
            maxLength={TEMPLATE_LIMITS.instructions}
            defaultValue={defaults.instructions ?? ""}
            placeholder="How to do it, links, checklists… Copied into each task's description."
            className="field field-sm"
          />
        </div>
      )}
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
  const [mode, setMode] = useState<"one" | "many" | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [lastCategory, setLastCategory] = useState("");
  const [bulkCount, setBulkCount] = useState(0);
  const [collapsed, setCollapsed] = useState<Set<string>>(
    () => new Set(templates.length > COLLAPSE_ABOVE ? templates.map((t) => t.category) : []),
  );

  const categories = useMemo(() => [...new Set(templates.map((t) => t.category))], [templates]);
  const owners = useMemo(
    () => [...new Set(templates.map((t) => t.defaultOwnerLabel).filter((o): o is string => !!o))].sort(),
    [templates],
  );
  const hiddenCount = templates.filter((t) => !t.active).length;

  const q = query.trim().toLowerCase();
  const grouped = useMemo(() => {
    const map = new Map<string, EditorTemplate[]>();
    for (const t of templates) {
      if (
        q &&
        ![t.name, t.category, t.instructions ?? "", t.defaultOwnerLabel ?? ""].some((s) => s.toLowerCase().includes(q))
      ) {
        continue;
      }
      map.set(t.category, [...(map.get(t.category) ?? []), t]);
    }
    return [...map.entries()];
  }, [templates, q]);
  const allCollapsed = categories.length > 0 && categories.every((c) => collapsed.has(c));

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

  function toggle(category: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }

  const addOne = createTaskTemplate.bind(null, podId);
  const addMany = createTaskTemplatesBulk.bind(null, podId);
  const rename = renameTaskTemplateCategory.bind(null, podId);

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
              placeholder="Search templates…"
              aria-label="Search templates"
              className="field field-sm w-full sm:w-64"
            />
          )}
          <p className="text-xs text-gs-gray">
            {templates.length} {templates.length === 1 ? "template" : "templates"}
            {categories.length > 0 && ` · ${categories.length} ${categories.length === 1 ? "category" : "categories"}`}
            {hiddenCount > 0 && ` · ${hiddenCount} hidden`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {categories.length > 1 && !q && (
            <button
              type="button"
              onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(categories))}
              className="btn btn-secondary btn-sm"
            >
              {allCollapsed ? "Expand all" : "Collapse all"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setMode(mode === "many" ? null : "many")}
            className="btn btn-secondary btn-sm"
            aria-expanded={mode === "many"}
          >
            + Add several
          </button>
          <button
            type="button"
            onClick={() => setMode(mode === "one" ? null : "one")}
            className="btn btn-primary btn-sm"
            aria-expanded={mode === "one"}
          >
            + Add template
          </button>
        </div>
      </div>

      {/* Add one */}
      {mode === "one" && (
        <ActionForm
          action={addOne}
          successMessage="Template added."
          onSubmit={(e) => setLastCategory(String(new FormData(e.currentTarget).get("category") ?? ""))}
          className="mt-3 rounded-xl border border-gs-gray/20 bg-white p-4 shadow-sm"
        >
          <p className="mb-3 text-sm font-semibold">New template for {teamName}</p>
          <TemplateFields defaults={{ category: lastCategory }} categories={categories} owners={owners} idPrefix="new" />
          <div className="mt-4 flex items-center gap-2">
            <SubmitButton pendingLabel="Adding…" className="btn btn-primary btn-sm">Add template</SubmitButton>
            <button type="button" onClick={() => setMode(null)} className="btn btn-secondary btn-sm">Close</button>
            <span className="text-xs text-gs-gray">The form stays open so you can add the next one.</span>
          </div>
        </ActionForm>
      )}

      {/* Add several */}
      {mode === "many" && (
        <ActionForm
          action={addMany}
          onSuccess={() => {
            setMode(null);
            setBulkCount(0);
          }}
          className="mt-3 rounded-xl border border-gs-gray/20 bg-white p-4 shadow-sm"
        >
          <p className="text-sm font-semibold">Add several templates to {teamName}</p>
          <p className="mb-3 text-xs text-gs-gray">
            One task per line, e.g. pasted from a spreadsheet column. They all share the settings below; you can edit
            any of them afterwards.
          </p>
          <div className="flex flex-col gap-1">
            <label htmlFor="bulk-names" className={LABEL}>Tasks, one per line</label>
            <textarea
              id="bulk-names"
              name="names"
              rows={6}
              required
              autoFocus
              onChange={(e) => setBulkCount(new Set(e.target.value.split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter(Boolean)).size)}
              placeholder={"Keyword research\nOn-page audit\nMonthly report"}
              className="field field-sm font-mono text-[13px]"
            />
          </div>
          <div className="mt-3">
            <TemplateFields defaults={{}} categories={categories} owners={owners} idPrefix="bulk" withName={false} />
          </div>
          <div className="mt-4 flex items-center gap-2">
            <SubmitButton pendingLabel="Adding…" disabled={bulkCount === 0} className="btn btn-primary btn-sm">
              {bulkCount > 0 ? `Add ${bulkCount} template${bulkCount === 1 ? "" : "s"}` : "Add templates"}
            </SubmitButton>
            <button type="button" onClick={() => setMode(null)} className="btn btn-secondary btn-sm">Cancel</button>
            {bulkCount > TEMPLATE_LIMITS.bulk && (
              <span className="text-xs text-gs-red">At most {TEMPLATE_LIMITS.bulk} at a time.</span>
            )}
          </div>
        </ActionForm>
      )}

      {/* Empty states */}
      {templates.length === 0 && mode === null && (
        <div className="mt-4 rounded-xl border border-dashed border-gs-gray/30 bg-white p-8 text-center">
          <p className="text-sm font-medium">No templates for {teamName} yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-gs-gray">
            Add the team&apos;s standard tasks one at a time, or paste a whole list with “Add several”. Group them in
            categories such as “Monthly reporting” or “Onboarding”.
          </p>
        </div>
      )}
      {templates.length > 0 && grouped.length === 0 && (
        <p className="mt-4 rounded-xl border border-gs-gray/15 bg-white p-6 text-sm text-gs-gray">No templates match “{query}”.</p>
      )}

      {/* Categories */}
      <div className="mt-4 flex flex-col gap-3">
        {grouped.map(([category, items]) => {
          const open = !!q || !collapsed.has(category);
          const all = templates.filter((t) => t.category === category);
          const hidden = all.filter((t) => !t.active).length;
          return (
            <section key={category} className="overflow-hidden rounded-xl border border-gs-gray/15 bg-white shadow-sm">
              <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => toggle(category)}
                  aria-expanded={open}
                  disabled={!!q}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <Chevron open={open} />
                  <span className="truncate text-sm font-semibold">{category}</span>
                  <span className="rounded-full bg-gs-light px-2 py-0.5 text-[11px] font-semibold tabular-nums text-gs-gray">
                    {q ? `${items.length} of ${all.length}` : all.length}
                  </span>
                  {hidden > 0 && <span className="text-xs text-gs-gray">{hidden} hidden</span>}
                </button>
                {open && renaming !== category && (
                  <button
                    type="button"
                    onClick={() => setRenaming(category)}
                    className="text-xs font-medium text-gs-gray hover:text-gs-black hover:underline"
                  >
                    Rename
                  </button>
                )}
              </div>

              {renaming === category && (
                <ActionForm
                  action={rename}
                  onSuccess={() => setRenaming(null)}
                  className="flex flex-wrap items-end gap-2 border-t border-gs-gray/10 bg-gs-light/40 px-4 py-3"
                >
                  <input type="hidden" name="from" value={category} />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <label htmlFor={`rename-${category}`} className={LABEL}>
                      New name (type an existing category’s name to merge the two)
                    </label>
                    <input
                      id={`rename-${category}`}
                      name="to"
                      required
                      maxLength={TEMPLATE_LIMITS.category}
                      defaultValue={category}
                      list="rename-categories"
                      className="field field-sm"
                      autoFocus
                      autoComplete="off"
                    />
                    <datalist id="rename-categories">
                      {categories.filter((c) => c !== category).map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </div>
                  <SubmitButton pendingLabel="Saving…" className="btn btn-primary btn-sm">Save</SubmitButton>
                  <button type="button" onClick={() => setRenaming(null)} className="btn btn-secondary btn-sm">Cancel</button>
                </ActionForm>
              )}

              {open && (
                <ul>
                  {items.map((t) => {
                    const index = all.findIndex((a) => a.id === t.id);
                    const rowBusy = busy.has(t.id);
                    const ACTION =
                      "rounded px-1.5 py-0.5 font-medium text-gs-gray hover:bg-gs-light hover:text-gs-black disabled:cursor-not-allowed disabled:opacity-30";
                    if (editingId === t.id) {
                      return (
                        <li key={t.id} className="border-t border-gs-gray/10 bg-gs-light/40 px-4 py-3">
                          <ActionForm
                            action={updateTaskTemplate.bind(null, t.id)}
                            successMessage="Template saved."
                            onSuccess={() => setEditingId(null)}
                          >
                            <TemplateFields defaults={t} categories={categories} owners={owners} idPrefix={`edit-${t.id}`} />
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                              <SubmitButton pendingLabel="Saving…" className="btn btn-primary btn-sm">Save</SubmitButton>
                              <button type="button" onClick={() => setEditingId(null)} className="btn btn-secondary btn-sm">
                                Cancel
                              </button>
                              {t.usedCount > 0 && (
                                <span className="text-xs text-gs-gray">
                                  Changes apply to tasks added from now on; the {t.usedCount} already created stay as they are.
                                </span>
                              )}
                            </div>
                          </ActionForm>
                        </li>
                      );
                    }
                    return (
                      <li
                        key={t.id}
                        aria-busy={rowBusy}
                        className={`flex flex-wrap items-start gap-x-3 gap-y-2 border-t border-gs-gray/10 px-4 py-2.5 transition-opacity sm:flex-nowrap ${
                          t.active ? "" : "bg-gs-light/40"
                        } ${rowBusy ? "opacity-50" : ""}`}
                      >
                        <div className={`min-w-0 flex-1 basis-60 ${t.active ? "" : "opacity-60"}`}>
                          <p className="text-sm leading-snug">
                            {t.name}
                            {!t.active && (
                              <span className="ml-2 rounded-full border border-gs-gray/30 px-1.5 py-px text-[10px] font-semibold uppercase text-gs-gray">
                                Hidden
                              </span>
                            )}
                          </p>
                          {t.instructions && <p className="mt-0.5 line-clamp-2 text-xs text-gs-gray">{t.instructions}</p>}
                          <p className="mt-0.5 text-xs text-gs-gray">
                            {FREQUENCY_LABEL[t.frequency]}
                            {t.defaultOwnerLabel && ` · ${t.defaultOwnerLabel}`}
                            {t.assignToLead ? " · Goes to the Lead" : " · Unassigned"}
                            {t.usedCount > 0 && ` · Used ${t.usedCount}×`}
                          </p>
                        </div>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${PRIORITY_STYLE[t.priority]}`}>
                          {PRIORITY_LABEL[t.priority]}
                        </span>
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
                            disabled={rowBusy || !!q || index === all.length - 1}
                            onClick={() => run(t.id, () => moveTaskTemplate(t.id, "down"))}
                            className={ACTION}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => setEditingId(t.id)}
                            className={ACTION}
                          >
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
                                  ? `\n\nThe ${t.usedCount} task${t.usedCount === 1 ? "" : "s"} already created from it stay as they are.`
                                  : "";
                              if (window.confirm(`Delete the template “${t.name}”?${note}`)) {
                                run(t.id, () => deleteTaskTemplate(t.id), "Template deleted.");
                              }
                            }}
                            className="rounded px-1.5 py-0.5 font-medium text-gs-red hover:bg-gs-red/5 disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            Delete
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
