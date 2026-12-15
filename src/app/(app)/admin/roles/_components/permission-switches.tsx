"use client";

import type { CatalogGroup } from "./permission-grid";

/**
 * One on/off row: a title, what it does underneath, and a switch on the right. The whole row is the click
 * target. The switch is a real checkbox named `name` with `value`, so a form submits exactly what is on.
 * `changed` highlights it as an unsaved change.
 */
export function SwitchRow({
  name,
  value,
  checked,
  onToggle,
  disabled = false,
  changed = false,
  title,
  badge,
  children,
}: {
  name: string;
  value: string;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
  changed?: boolean;
  title: React.ReactNode;
  /** Extra label next to the title (e.g. where a permission also comes from). */
  badge?: React.ReactNode;
  /** The description line(s) under the title. */
  children?: React.ReactNode;
}) {
  return (
    <label
      className={`flex items-center justify-between gap-4 px-5 py-3.5 transition-colors ${
        disabled ? "cursor-default" : "cursor-pointer hover:bg-gs-light/40"
      } ${changed ? "bg-amber-50/80 hover:bg-amber-50" : ""}`}
    >
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-gs-black">
          {title}
          {changed && (
            <span className="rounded-full bg-amber-100 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-amber-800">
              {checked ? "Adding" : "Removing"}
            </span>
          )}
          {badge}
        </span>
        {children}
      </span>
      <span className="relative inline-flex shrink-0 items-center">
        <input
          type="checkbox"
          role="switch"
          name={name}
          value={value}
          checked={checked}
          disabled={disabled}
          onChange={onToggle}
          className="peer absolute inset-0 h-full w-full cursor-[inherit] opacity-0"
        />
        <span
          aria-hidden
          className={`flex h-6 w-11 items-center rounded-full p-0.5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-gs-red/40 peer-focus-visible:ring-offset-2 ${
            checked ? "bg-gs-red" : "bg-gs-gray/30"
          } ${disabled ? "opacity-50" : ""}`}
        >
          <span className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-5" : "translate-x-0"}`} />
        </span>
      </span>
    </label>
  );
}

/**
 * Every catalog permission as an on/off switch, grouped, with what it does underneath. With `saved`, rows
 * that differ from it are highlighted as unsaved. `via` names the Permission Sets that already give a
 * permission, so a switched-off permission that the role still gets through a set says so.
 */
export function PermissionSwitches({
  catalog,
  value,
  onToggle,
  saved,
  via,
  locked = false,
  name = "permissions",
}: {
  catalog: CatalogGroup[];
  value: string[];
  onToggle: (key: string) => void;
  saved?: string[];
  via?: Record<string, string[]>;
  /** Shown, never changed (Admin). */
  locked?: boolean;
  name?: string;
}) {
  return (
    <div className="divide-y divide-gs-gray/10">
      {catalog.map(({ group, items }) => (
        <fieldset key={group} className="min-w-0">
          <legend className="sr-only">{group}</legend>
          <p aria-hidden className="bg-gs-light/60 px-5 py-2 text-[11px] font-semibold uppercase tracking-wider text-gs-gray">
            {group}
          </p>
          <ul className="divide-y divide-gs-gray/10">
            {items.map((p) => {
              const on = value.includes(p.key);
              const fromSets = !on ? (via?.[p.key] ?? []) : [];
              return (
                <li key={p.key}>
                  <SwitchRow
                    name={name}
                    value={p.key}
                    checked={on}
                    onToggle={() => onToggle(p.key)}
                    disabled={locked}
                    changed={saved !== undefined && on !== saved.includes(p.key)}
                    title={p.label}
                    badge={
                      fromSets.length > 0 && (
                        <span className="rounded-full bg-sky-50 px-1.5 py-px text-[10px] font-semibold text-sky-800">
                          Given by {fromSets.join(", ")}
                        </span>
                      )
                    }
                  >
                    <span className="mt-0.5 block text-xs leading-relaxed text-gs-gray">{p.description}</span>
                  </SwitchRow>
                </li>
              );
            })}
          </ul>
        </fieldset>
      ))}
    </div>
  );
}

export type SetOption = { id: string; name: string; description: string | null; permissions: string[]; permissionLabels: string[] };

/** The Permission Sets that can be switched on for a role, each with the permissions it gives. */
export function SetSwitches({
  sets,
  value,
  onToggle,
  saved,
  name = "accessRoleIds",
}: {
  sets: SetOption[];
  value: string[];
  onToggle: (id: string) => void;
  saved?: string[];
  name?: string;
}) {
  return (
    <ul className="divide-y divide-gs-gray/10">
      {sets.map((s) => {
        const on = value.includes(s.id);
        return (
          <li key={s.id}>
            <SwitchRow
              name={name}
              value={s.id}
              checked={on}
              onToggle={() => onToggle(s.id)}
              changed={saved !== undefined && on !== saved.includes(s.id)}
              title={s.name}
            >
              {s.description && <span className="mt-0.5 block text-xs leading-relaxed text-gs-gray">{s.description}</span>}
              <span className="mt-1.5 flex flex-wrap gap-1.5">
                {s.permissionLabels.length > 0 ? (
                  s.permissionLabels.map((label) => (
                    <span key={label} className="rounded-full bg-gs-light px-2 py-0.5 text-[11px] text-gs-gray">
                      {label}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-gs-gray">Gives no permissions yet</span>
                )}
              </span>
            </SwitchRow>
          </li>
        );
      })}
    </ul>
  );
}

/** For each permission key, the names of the switched-on sets that give it. */
export function permissionsViaSets(sets: SetOption[], onIds: string[]): Record<string, string[]> {
  const via: Record<string, string[]> = {};
  for (const s of sets) {
    if (!onIds.includes(s.id)) continue;
    for (const key of s.permissions) (via[key] ??= []).push(s.name);
  }
  return via;
}
