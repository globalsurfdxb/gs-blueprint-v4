"use client";

import { Select } from "@/components/select";
import { CUSTOM_ROLE_PREFIX, ROLE_LABELS, ROLE_VALUES, customRoleOption, type RoleValue } from "@/lib/user-roles";

export type CustomRoleOption = { id: string; name: string; baseRole: string };

/**
 * The built-in role a picker value stands for: the value itself for a built-in role, or a custom role's
 * base. The cluster / pod / pod-restriction fields follow this, so a custom role asks for exactly what
 * its base role does.
 */
export function baseRoleOf(value: string, customRoles: CustomRoleOption[]): string {
  if (!value.startsWith(CUSTOM_ROLE_PREFIX)) return value;
  const id = value.slice(CUSTOM_ROLE_PREFIX.length);
  return customRoles.find((c) => c.id === id)?.baseRole ?? "";
}

/** The role picker for the user forms: built-in roles, then custom roles (each showing what it is based on). */
export function RoleSelect({
  id,
  value,
  onChange,
  customRoles,
  className,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  customRoles: CustomRoleOption[];
  className?: string;
}) {
  const builtin = ROLE_VALUES.map((r) => (
    <option key={r} value={r}>
      {ROLE_LABELS[r]}
    </option>
  ));
  return (
    <Select id={id} name="role" value={value} required onChange={(e) => onChange(e.target.value)} className={className}>
      {customRoles.length === 0 ? (
        builtin
      ) : (
        <>
          <optgroup label="Built-in roles">{builtin}</optgroup>
          <optgroup label="Custom roles">
            {customRoles.map((c) => (
              <option key={c.id} value={customRoleOption(c.id)} data-sub={`Based on ${ROLE_LABELS[c.baseRole as RoleValue] ?? c.baseRole}`}>
                {c.name}
              </option>
            ))}
          </optgroup>
        </>
      )}
    </Select>
  );
}
