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

const PRIORITY_STYLE: Record<CatalogTemplate["priority"], string> = {
  URGENT: "bg-gs-red/10 text-gs-red",
  HIGH: "bg-amber-100 text-amber-700",
  MEDIUM: "bg-gs-light text-gs-gray",
  LOW: "bg-gs-light text-gs-gray",
};

/** "+ Add from catalog" on a Task Group whose discipline has a Task Catalog. Opens a picker of the
 * discipline's standard tasks; the chosen ones are bulk-created into the group (optionally into a
 * sprint). Loads the catalog when opened, so it never weighs on the project page. */
export function CatalogButton({ groupId }: { groupId: string }) {
  const router = useRouter();
  const { addToast } = useToast();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<CatalogOptions | null>(null);
  const [loading, startLoad] = useTransition();
  const [submitting, startSubmit] = useTransition();

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [freq, setFreq] = useState("all");
  const [sprintId, setSprintId] = useState("");

  // Reloaded on every open (not cached for the page's life), so "Already added" reflects tasks added since — by this
  // picker or by anyone else.
  function openModal() {
    setOpen(true);
    startLoad(async () => {
      const res = await getCatalogOptions(groupId);
      if (isFailure(res)) {
        addToast(res.error, "error");
        setOpen(false);
      } else {
        setOptions(res);
      }
    });
  }

  function close() {
    setOpen(false);
    setSelected(new Set());
    setQuery("");
    setFreq("all");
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
          (!q || t.name.toLowerCase().includes(q) || t.category.toLowerCase().includes(q)),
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
      for (const t of items.filter((i) => !i.alreadyAdded)) {
        if (on) next.add(t.id);
        else next.delete(t.id);
      }
      return next;
    });
  }

  function submit() {
    const ids = [...selected];
    if (ids.length === 0) return;
    startSubmit(async () => {
      const res = await addTasksFromCatalog({ groupId, sprintId: sprintId || null, templateIds: ids });
      if (isFailure(res)) {
        addToast(res.error, "error");
      } else {
        addToast(
          `Added ${res.created} task${res.created === 1 ? "" : "s"}${sprintId ? " to the sprint" : " to the group"}.` +
            (res.skipped > 0 ? ` ${res.skipped} skipped — already open in this group.` : ""),
          "success",
        );
        close();
        router.refresh();
      }
    });
  }

  return (
    <>
      <button type="button" onClick={openModal} className="btn btn-secondary btn-sm">
        + Add from catalog
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/40" onClick={close} aria-hidden />
          <div className="relative z-10 flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-gs-gray/15 px-5 py-4">
              <div>
                <h2 className="text-base font-semibold">
                  Add tasks from the {options?.podName || ""} catalog
                </h2>
                <p className="mt-0.5 text-xs text-gs-gray">
                  Standard tasks for this discipline. Picked tasks are created in{" "}
                  <span className="font-medium">{options?.groupName}</span>
                  {options?.sprintWorkflowEnabled ? " — choose a sprint or leave them in the backlog." : "."}
                </p>
              </div>
              <button type="button" onClick={close} aria-label="Close" className="text-gs-gray hover:text-gs-black">
                ✕
              </button>
            </div>

            {loading && <p className="px-5 py-8 text-sm text-gs-gray">Loading catalog…</p>}

            {!loading && options && templates.length === 0 && (
              <p className="px-5 py-8 text-sm text-gs-gray">This discipline has no catalog tasks yet.</p>
            )}

            {!loading && options && templates.length > 0 && (
              <>
                <div className="flex flex-wrap items-center gap-2 border-b border-gs-gray/10 px-5 py-3">
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search tasks…"
                    className="field field-sm w-full sm:w-56"
                    aria-label="Search catalog tasks"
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
                      onChange={(e) => setSprintId(e.target.value)}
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
                    const addable = items.filter((t) => !t.alreadyAdded);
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
                          {items.map((t) => (
                            <li key={t.id}>
                              <label
                                className={`flex items-start gap-3 rounded px-1 py-1.5 ${
                                  t.alreadyAdded ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-gs-light/60"
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={!t.alreadyAdded && selected.has(t.id)}
                                  disabled={t.alreadyAdded}
                                  onChange={() => toggle(t.id)}
                                  className="mt-0.5 h-4 w-4"
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="block text-sm leading-snug">{t.name}</span>
                                  <span className="block text-xs text-gs-gray">
                                    {t.frequencyLabel}
                                    {t.defaultOwnerLabel ? ` · ${t.defaultOwnerLabel}` : ""}
                                    {t.alreadyAdded ? " · Already added — open in this group" : ""}
                                  </span>
                                </span>
                                <span
                                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${PRIORITY_STYLE[t.priority]}`}
                                >
                                  {t.priority}
                                </span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-gs-gray/15 bg-gs-light/50 px-5 py-3">
                  <span className="text-xs text-gs-gray">{selected.size} selected</span>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={close} className="btn btn-secondary btn-sm">
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={submit}
                      disabled={selected.size === 0 || submitting}
                      className="btn btn-primary btn-sm disabled:opacity-50"
                    >
                      {submitting ? "Adding…" : selected.size > 0 ? `Add ${selected.size} task${selected.size === 1 ? "" : "s"}` : "Add tasks"}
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
