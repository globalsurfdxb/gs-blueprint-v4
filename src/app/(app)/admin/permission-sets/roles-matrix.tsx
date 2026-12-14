"use client";

import { Fragment, useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { updateRolePermissions } from "@/lib/actions/access-roles";
import type { CatalogGroup } from "./permission-grid";

export type RoleColumn = {
  role: string;
  label: string;
  /** Admin: every permission, always — shown, never edited. */
  locked: boolean;
  /** Active users with this role who take its permissions (ACS without a cluster excluded). */
  affectedUsers: number;
  saved: string[];
  defaults: string[];
};

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((k) => b.includes(k));

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="mx-auto h-4 w-4 text-gs-gray/70">
      <path fill="currentColor" d="M8.1 14.3 3.8 10l1.4-1.4 2.9 2.9 6.7-6.7 1.4 1.4z" />
    </svg>
  );
}

/**
 * Roles × permissions grid: tick or untick each role's account-wide permissions in place, review the
 * pending changes in the bar underneath, then save them all at once. Only the roles that changed are
 * sent, so an untouched role is never overwritten.
 */
export function RolesMatrix({ roles, catalog }: { roles: RoleColumn[]; catalog: CatalogGroup[] }) {
  const editable = roles.filter((r) => !r.locked);
  const initial = () => Object.fromEntries(editable.map((r) => [r.role, r.saved]));
  const [perms, setPerms] = useState<Record<string, string[]>>(initial);

  const labelOf = new Map(catalog.flatMap((g) => g.items).map((p) => [p.key as string, p.label]));
  const order = catalog.flatMap((g) => g.items.map((p) => p.key as string));
  const sorted = (keys: string[]) => order.filter((k) => keys.includes(k));

  const toggle = (role: string, key: string) =>
    setPerms((prev) => {
      const cur = prev[role] ?? [];
      return { ...prev, [role]: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key] };
    });

  const changes = editable
    .map((r) => {
      const now = perms[r.role] ?? [];
      return {
        ...r,
        now,
        added: sorted(now.filter((k) => !r.saved.includes(k))),
        removed: sorted(r.saved.filter((k) => !now.includes(k))),
      };
    })
    .filter((c) => c.added.length > 0 || c.removed.length > 0);
  const dirty = changes.length > 0;
  const cols = roles.length + 1;

  return (
    <ActionForm
      action={updateRolePermissions}
      successMessage="Role permissions saved."
      className="overflow-hidden rounded-xl border border-gs-gray/15 bg-white shadow-sm"
    >
      {/* Only the changed roles are submitted. */}
      {changes.map((c) => (
        <Fragment key={c.role}>
          <input type="hidden" name="role" value={c.role} />
          {c.now.map((k) => (
            <input key={k} type="hidden" name={`perm:${c.role}`} value={k} />
          ))}
        </Fragment>
      ))}

      <p className="px-4 pt-3 text-xs text-gs-gray sm:hidden">Swipe sideways to see every role.</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-sm sm:min-w-[900px]">
          <thead className="border-b border-gs-gray/10 bg-gs-light">
            <tr>
              <th className="sticky left-0 z-10 w-[10rem] bg-gs-light px-4 py-3 text-left align-bottom text-[11px] font-semibold uppercase tracking-wider text-gs-gray sm:w-[22rem]">
                Permission
              </th>
              {roles.map((r) => {
                const custom = !r.locked && !sameSet(r.saved, r.defaults);
                return (
                  <th key={r.role} scope="col" className="px-2 py-3 text-center align-bottom">
                    <span className="block text-[13px] font-semibold leading-tight text-gs-black">{r.label}</span>
                    <span className="mt-1 block text-[11px] font-normal text-gs-gray">
                      {r.locked ? "Locked" : `${r.affectedUsers} ${r.affectedUsers === 1 ? "user" : "users"}`}
                    </span>
                    {custom && (
                      <span className="mt-1 inline-block rounded-full bg-amber-50 px-1.5 py-px text-[10px] font-medium text-amber-700">
                        Custom
                      </span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {catalog.map(({ group, items }) => (
              <Fragment key={group}>
                <tr className="border-t border-gs-gray/10">
                  <td
                    colSpan={cols}
                    className="bg-gs-light/40 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-gs-gray"
                  >
                    {group}
                  </td>
                </tr>
                {items.map((p) => (
                  <tr key={p.key} className="border-t border-gs-gray/10">
                    <th scope="row" className="sticky left-0 z-[1] bg-white px-4 py-2.5 text-left align-middle font-normal">
                      <span className="block font-medium text-gs-black">{p.label}</span>
                      <span className="mt-0.5 hidden text-xs text-gs-gray sm:line-clamp-2" title={p.description}>
                        {p.description}
                      </span>
                    </th>
                    {roles.map((r) => {
                      if (r.locked) {
                        return (
                          <td key={r.role} className="px-2 py-2.5 text-center" title="Admin always has every permission">
                            <CheckIcon />
                          </td>
                        );
                      }
                      const on = (perms[r.role] ?? []).includes(p.key);
                      const changed = on !== r.saved.includes(p.key);
                      return (
                        <td key={r.role} className={`p-0 text-center ${changed ? "bg-amber-50" : ""}`}>
                          <label className="flex min-h-12 w-full items-center justify-center">
                            <input
                              type="checkbox"
                              checked={on}
                              onChange={() => toggle(r.role, p.key)}
                              aria-label={`${p.label} for ${r.label}`}
                              className="h-4 w-4"
                            />
                          </label>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>

          <tfoot>
            <tr className="border-t border-gs-gray/15 bg-gs-light">
              <th scope="row" className="sticky left-0 z-[1] bg-gs-light px-4 py-2.5 text-left text-xs font-medium text-gs-gray">
                Original settings
              </th>
              {roles.map((r) => {
                if (r.locked) return <td key={r.role} className="px-2 py-2.5 text-center text-xs text-gs-gray/60">—</td>;
                const atDefault = sameSet(perms[r.role] ?? [], r.defaults);
                return (
                  <td key={r.role} className="px-2 py-2.5 text-center text-xs">
                    {atDefault ? (
                      <span className="text-gs-gray/70">As original</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPerms((prev) => ({ ...prev, [r.role]: r.defaults }))}
                        className="font-medium text-gs-red hover:underline"
                      >
                        Restore
                      </button>
                    )}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        </table>
      </div>

      <div
        className={`flex flex-wrap items-center gap-3 border-t px-4 py-3 ${
          dirty ? "border-amber-200 bg-amber-50/70" : "border-gs-gray/10 bg-white"
        }`}
      >
        {dirty ? (
          <div className="min-w-0 flex-1 text-xs">
            <p className="font-semibold text-gs-black">
              Unsaved changes — they apply to everyone with the role from their next page load
            </p>
            <ul className="mt-1 space-y-0.5">
              {changes.map((c) => (
                <li key={c.role} className="text-gs-gray">
                  <span className="font-medium text-gs-black">{c.label}</span> ({c.affectedUsers}{" "}
                  {c.affectedUsers === 1 ? "user" : "users"}):{" "}
                  {[
                    ...c.added.map((k) => (
                      <span key={`+${k}`} className="text-emerald-700">+ {labelOf.get(k)}</span>
                    )),
                    ...c.removed.map((k) => (
                      <span key={`-${k}`} className="text-gs-red">− {labelOf.get(k)}</span>
                    )),
                  ].map((el, i) => (
                    <Fragment key={el.key}>
                      {i > 0 && ", "}
                      {el}
                    </Fragment>
                  ))}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="min-w-0 flex-1 text-xs text-gs-gray">
            Tick or untick a box, then save. Changes apply to everyone with that role.
          </p>
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPerms(initial())}
            disabled={!dirty}
            className="btn btn-secondary btn-sm disabled:opacity-50"
          >
            Discard
          </button>
          <SubmitButton disabled={!dirty} pendingLabel="Saving…" className="btn btn-primary btn-sm">
            Save changes
          </SubmitButton>
        </div>
      </div>
    </ActionForm>
  );
}
