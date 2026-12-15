"use client";

import { useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { EditRoleForm } from "./edit-role-form";

type EditRoleProps = Omit<React.ComponentProps<typeof EditRoleForm>, "onSuccess">;

/**
 * The top of a user's page: their name with their role beside it (linking to the role in Roles & Permissions), what
 * the role lets them do, and "Change role", which opens the role form right under the header. Every user holds
 * exactly one role, so changing it replaces it.
 */
export function UserHeader({
  name,
  role,
  edit,
}: {
  name: string;
  role: { label: string; scope: string; href: string; summary: string } | null;
  /** The role form's settings, or null when the user has no role row to change. */
  edit: EditRoleProps | null;
}) {
  const [editing, setEditing] = useState(false);

  return (
    <>
      <PageHeader
        title={name}
        titleAside={
          role ? (
            <Link
              href={role.href}
              title="Open this role in Roles & Permissions"
              className="rounded-full border border-gs-gray/20 bg-white px-3 py-1 text-sm font-medium text-gs-black hover:border-gs-gray/40"
            >
              {role.label}
              {role.scope && <span className="font-normal text-gs-gray"> · {role.scope}</span>}
            </Link>
          ) : (
            <span className="rounded-full bg-amber-50 px-3 py-1 text-sm text-amber-800">No role</span>
          )
        }
        description={role?.summary ?? "No role assigned. This shouldn't happen; contact support."}
        actions={
          edit && (
            <button
              type="button"
              onClick={() => setEditing((e) => !e)}
              aria-expanded={editing}
              className="btn btn-secondary btn-sm"
            >
              {editing ? "Cancel" : "Change role"}
            </button>
          )
        }
      />
      {edit && editing && (
        <div className="mt-4 rounded-lg border border-gs-gray/15 bg-white p-5">
          <p className="text-sm font-semibold">Change role</p>
          <p className="mb-3 mt-0.5 text-xs text-gs-gray">Every user holds exactly one role; this replaces it.</p>
          <EditRoleForm {...edit} onSuccess={() => setEditing(false)} />
        </div>
      )}
    </>
  );
}
