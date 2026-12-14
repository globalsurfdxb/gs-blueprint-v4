"use client";

import type { PermissionDef } from "@/lib/access/catalog";

export type CatalogGroup = { group: string; items: PermissionDef[] };

/** The grouped permission checkboxes, shared by the role cards and the Permission Set forms.
 * `selected` seeds which are ticked; the name is always "permissions" so the actions read them. */
export function PermissionGrid({ catalog, selected }: { catalog: CatalogGroup[]; selected: string[] }) {
  const set = new Set(selected);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {catalog.map(({ group, items }) => (
        <fieldset key={group} className="rounded-lg border border-gs-gray/15 p-3">
          <legend className="px-1 text-[11px] font-semibold uppercase tracking-wider text-gs-gray">{group}</legend>
          <div className="flex flex-col gap-2">
            {items.map((p) => (
              <label key={p.key} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  name="permissions"
                  value={p.key}
                  defaultChecked={set.has(p.key)}
                  className="mt-0.5 h-4 w-4 shrink-0"
                />
                <span>
                  <span className="font-medium">{p.label}</span>
                  <span className="block text-xs text-gs-gray">{p.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
