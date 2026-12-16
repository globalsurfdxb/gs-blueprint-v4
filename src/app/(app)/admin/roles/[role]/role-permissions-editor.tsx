"use client";

import Link from "next/link";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { saveRolePermissions } from "@/lib/actions/roles";
import type { CatalogGroup } from "../_components/permission-grid";
import { PermissionSwitches, SetSwitches, permissionsViaSets, type SetOption } from "../_components/permission-switches";

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((k) => b.includes(k));
const diffCount = (now: string[], saved: string[]) =>
  now.filter((k) => !saved.includes(k)).length + saved.filter((k) => !now.includes(k)).length;
const toggleIn = (list: string[], key: string) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);

/**
 * One role's permissions and Permission Sets as switches, saved together. Changes stay local (highlighted)
 * until Save; Discard puts the saved ones back. Built-in roles can also go back to their original
 * permissions. Admin is shown locked, with no sets (it already holds everything).
 */
export function RolePermissionsEditor({
  roleValue,
  roleName,
  catalog,
  saved,
  defaults,
  locked,
  people,
  sets,
  savedSets,
}: {
  /** The role as the save action reads it: "LEAD" or "custom:<id>". */
  roleValue: string;
  roleName: string;
  catalog: CatalogGroup[];
  saved: string[];
  /** A built-in role's original permissions; undefined for custom roles and Admin. */
  defaults?: string[];
  locked: boolean;
  /** Active people the role's permissions apply to. */
  people: number;
  /** Every Permission Set, and the ones switched on for this role. */
  sets: SetOption[];
  savedSets: string[];
}) {
  const [perms, setPerms] = useState(saved);
  const [setIds, setSetIds] = useState(savedSets);
  const total = catalog.reduce((n, g) => n + g.items.length, 0);
  const changes = diffCount(perms, saved) + diffCount(setIds, savedSets);
  const dirty = changes > 0;
  const canRestore = !locked && defaults !== undefined && !sameSet(perms, defaults);

  const via = permissionsViaSets(sets, setIds);
  const effective = new Set([...perms, ...Object.keys(via)]).size;

  return (
    <ActionForm
      action={saveRolePermissions}
      successMessage="Permissions saved."
      className="overflow-hidden rounded-xl border border-gs-gray/15 bg-white shadow-sm"
    >
      <input type="hidden" name="role" value={roleValue} />
      {!locked && <input type="hidden" name="sets" value="1" />}

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gs-gray/10 px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-gs-black">Permissions</h2>
          <p className="mt-0.5 text-xs text-gs-gray">
            {locked
              ? `${roleName} always has every permission. This can't be changed.`
              : `${perms.length} of ${total} switched on${effective > perms.length ? ` · ${effective} including Permission Sets` : ""}`}
          </p>
        </div>
        {canRestore && (
          <button type="button" onClick={() => setPerms(defaults)} className="text-xs font-medium text-gs-red hover:underline">
            Restore original permissions
          </button>
        )}
      </div>

      <PermissionSwitches
        catalog={catalog}
        value={locked ? catalog.flatMap((g) => g.items.map((p) => p.key)) : perms}
        saved={locked ? undefined : saved}
        via={locked ? undefined : via}
        onToggle={(key) => setPerms((cur) => toggleIn(cur, key))}
        locked={locked}
      />

      {!locked && (
        <section aria-labelledby="role-sets-heading" className="border-t border-gs-gray/15">
          <div className="bg-gs-light/60 px-5 py-3">
            <h2 id="role-sets-heading" className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">
              Permission Sets
            </h2>
            <p className="mt-0.5 text-xs text-gs-gray">
              Switch a set on to give its permissions to everyone with {roleName}, including people given the role later.
            </p>
          </div>
          {sets.length === 0 ? (
            <p className="px-5 py-4 text-xs text-gs-gray">
              No Permission Sets yet.{" "}
              <Link href="/admin/roles/permission-sets" className="font-medium text-gs-red hover:underline">
                Create one
              </Link>{" "}
              to switch it on here.
            </p>
          ) : (
            <SetSwitches sets={sets} value={setIds} saved={savedSets} onToggle={(id) => setSetIds((cur) => toggleIn(cur, id))} />
          )}
        </section>
      )}

      {!locked && (
        <div
          className={`sticky bottom-0 flex flex-wrap items-center gap-3 border-t px-5 py-3 ${
            dirty ? "border-amber-200 bg-amber-50" : "border-gs-gray/10 bg-white"
          }`}
        >
          <p className={`min-w-0 flex-1 text-xs text-gs-gray ${dirty ? "" : "hidden sm:block"}`}>
            {dirty ? (
              <>
                <span className="font-semibold text-gs-black">
                  {changes} unsaved {changes === 1 ? "change" : "changes"}
                </span>{" "}
                · applies to {people} {people === 1 ? "person" : "people"} from their next page load
              </>
            ) : (
              <>Switch permissions or sets on or off, then save. Changes apply to everyone with this role.</>
            )}
          </p>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setPerms(saved);
                setSetIds(savedSets);
              }}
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
      )}
    </ActionForm>
  );
}
