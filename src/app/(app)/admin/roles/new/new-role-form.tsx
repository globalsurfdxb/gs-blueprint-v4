"use client";

import Link from "next/link";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { createCustomRole } from "@/lib/actions/roles";
import type { CatalogGroup } from "../_components/permission-grid";
import { PermissionSwitches, SetSwitches, permissionsViaSets, type SetOption } from "../_components/permission-switches";

export type BaseOption = {
  role: string;
  label: string;
  summary: string;
  scope: string;
  /** The built-in role's current permissions and Permission Sets, used to start the new role from. */
  permissions: string[];
  setIds: string[];
};

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((k) => b.includes(k));
const toggleIn = (list: string[], key: string) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);

const STEP = "rounded-xl border border-gs-gray/15 bg-white shadow-sm";
const STEP_HEAD = "flex items-start gap-3 px-5 pt-5";

function StepNumber({ n }: { n: number }) {
  return (
    <span
      aria-hidden
      className="mt-px flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gs-black text-xs font-semibold text-white"
    >
      {n}
    </span>
  );
}

export function NewRoleForm({
  catalog,
  bases,
  sets,
  initial,
}: {
  catalog: CatalogGroup[];
  bases: BaseOption[];
  sets: SetOption[];
  /** Pre-filled when duplicating an existing role (permissions and setIds null = start from the base). */
  initial: { name: string; description: string; baseRole: string; permissions: string[] | null; setIds: string[] | null };
}) {
  const baseFor = (role: string) => bases.find((b) => b.role === role);
  const [baseRole, setBaseRole] = useState(initial.baseRole);
  const [perms, setPerms] = useState<string[]>(initial.permissions ?? baseFor(initial.baseRole)?.permissions ?? []);
  const [setIds, setSetIds] = useState<string[]>(initial.setIds ?? baseFor(initial.baseRole)?.setIds ?? []);
  // Until the Admin changes a permission or set by hand, picking another base starts from that base's.
  const [touched, setTouched] = useState(initial.permissions !== null);
  const base = baseFor(baseRole);

  const startFrom = (b: BaseOption | undefined) => {
    setPerms(b?.permissions ?? []);
    setSetIds(b?.setIds ?? []);
  };
  const pickBase = (role: string) => {
    setBaseRole(role);
    if (!touched) startFrom(baseFor(role));
  };
  const toggle = (key: string) => {
    setTouched(true);
    setPerms((cur) => toggleIn(cur, key));
  };
  const toggleSet = (id: string) => {
    setTouched(true);
    setSetIds((cur) => toggleIn(cur, id));
  };
  const total = catalog.reduce((n, g) => n + g.items.length, 0);
  const matchesBase = base !== undefined && sameSet(base.permissions, perms) && sameSet(base.setIds, setIds);

  return (
    <ActionForm action={createCustomRole} className="flex flex-col gap-4">
      <section className={STEP} aria-labelledby="step-name">
        <div className={STEP_HEAD}>
          <StepNumber n={1} />
          <div>
            <h2 id="step-name" className="text-sm font-semibold text-gs-black">
              Name the role
            </h2>
            <p className="mt-0.5 text-xs text-gs-gray">Shown wherever a person&apos;s role appears.</p>
          </div>
        </div>
        <div className="grid gap-4 px-5 pb-5 pt-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">Name</span>
            <input
              name="name"
              required
              minLength={2}
              maxLength={60}
              defaultValue={initial.name}
              placeholder="e.g. QA Tester"
              autoFocus
              className="field w-full"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">
              Description <span className="font-normal text-gs-gray">(optional)</span>
            </span>
            <input
              name="description"
              maxLength={200}
              defaultValue={initial.description}
              placeholder="Who this role is for"
              className="field w-full"
            />
          </label>
        </div>
      </section>

      <section className={STEP} aria-labelledby="step-base">
        <div className={STEP_HEAD}>
          <StepNumber n={2} />
          <div>
            <h2 id="step-base" className="text-sm font-semibold text-gs-black">
              Choose what it&apos;s based on
            </h2>
            <p className="mt-0.5 text-xs text-gs-gray">
              The new role works like this role in its own cluster or team: same scope, same day-to-day authority.
              This can&apos;t be changed later.
            </p>
          </div>
        </div>
        <fieldset className="grid gap-2 px-5 pb-5 pt-4 sm:grid-cols-2">
          <legend className="sr-only">Based on</legend>
          {bases.map((b) => {
            const selected = b.role === baseRole;
            return (
              <label
                key={b.role}
                className={`flex cursor-pointer gap-3 rounded-lg border p-3.5 transition-colors ${
                  selected ? "border-gs-red bg-gs-red/[0.04] ring-1 ring-gs-red" : "border-gs-gray/20 hover:border-gs-gray/40"
                }`}
              >
                <input
                  type="radio"
                  name="baseRole"
                  value={b.role}
                  checked={selected}
                  onChange={() => pickBase(b.role)}
                  required
                  className="mt-0.5 h-4 w-4 shrink-0 accent-gs-red"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-gs-black">{b.label}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-gs-gray">{b.summary}</span>
                  <span className="mt-1.5 block text-[11px] font-medium text-gs-gray/90">{b.scope}</span>
                </span>
              </label>
            );
          })}
        </fieldset>
      </section>

      <section className={`${STEP} overflow-hidden`} aria-labelledby="step-perms">
        <div className={`${STEP_HEAD} pb-4`}>
          <StepNumber n={3} />
          <div className="min-w-0 flex-1">
            <h2 id="step-perms" className="text-sm font-semibold text-gs-black">
              Set its permissions
            </h2>
            <p className="mt-0.5 text-xs text-gs-gray">
              {perms.length} of {total} switched on
              {base && (matchesBase ? ` · the same as ${base.label} today` : ` · changed from ${base.label}`)}
            </p>
          </div>
          {base && touched && !matchesBase && (
            <button
              type="button"
              onClick={() => startFrom(base)}
              className="shrink-0 text-xs font-medium text-gs-red hover:underline"
            >
              Start from {base.label}&apos;s
            </button>
          )}
        </div>
        <div className="border-t border-gs-gray/10">
          <PermissionSwitches catalog={catalog} value={perms} onToggle={toggle} via={permissionsViaSets(sets, setIds)} />
        </div>
        {sets.length > 0 && (
          <div className="border-t border-gs-gray/15">
            <div className="bg-gs-light/60 px-5 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Permission Sets</p>
              <p className="mt-0.5 text-xs text-gs-gray">Switch a set on to give its permissions to everyone with this role.</p>
            </div>
            <SetSwitches sets={sets} value={setIds} onToggle={toggleSet} />
          </div>
        )}
      </section>

      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-3 rounded-xl border border-gs-gray/15 bg-white/95 px-5 py-3 shadow-md backdrop-blur">
        <p className="min-w-0 flex-1 text-xs text-gs-gray">
          After creating it, give the role to people from their page in Users &amp; Roles.
        </p>
        <Link href="/admin/roles" className="btn btn-secondary btn-sm">
          Cancel
        </Link>
        <SubmitButton pendingLabel="Creating…" className="btn btn-primary btn-sm">
          Create role
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
