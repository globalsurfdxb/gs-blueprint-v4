"use client";

import { useState } from "react";
import { ActionForm } from "@/components/action-form";
import { SaveButton } from "@/components/save-button";
import { Select } from "@/components/select";
import { customRoleOption } from "@/lib/user-roles";
import { RoleSelect, baseRoleOf, type CustomRoleOption } from "../role-select";

type ClusterWithPods = {
  id: string;
  name: string;
  pods: { id: string; name: string }[];
};

// Cross-cutting roles, like Admin — not tied to any cluster or pod.
const UNSCOPED_ROLES = ["ADMIN", "ACCOUNTANT"];

export function EditRoleForm({
  clusters,
  customRoles = [],
  defaults,
  action,
  onSuccess,
}: {
  clusters: ClusterWithPods[];
  customRoles?: CustomRoleOption[];
  defaults: {
    role: string;
    customRoleId?: string | null;
    clusterId: string | null;
    podId: string | null;
    restrictedPodIds?: string[];
  };
  action: (formData: FormData) => void;
  /** After a successful save, e.g. to close the panel it opened in. */
  onSuccess?: () => void;
}) {
  const [role, setRole] = useState(defaults.customRoleId ? customRoleOption(defaults.customRoleId) : defaults.role);
  const [clusterId, setClusterId] = useState<string>(defaults.clusterId ?? "");

  // A custom role asks for exactly what the built-in role it is based on asks for.
  const base = baseRoleOf(role, customRoles);
  const selectedCluster = clusters.find((c) => c.id === clusterId);
  const needsCluster = !UNSCOPED_ROLES.includes(base);
  // ACS may be cluster-less (PRD v1.26): a view-only coordinator (Dependency Tracker).
  const clusterOptional = base === "ACCOUNT_CLIENT_SERVICES";
  const canHavePod = base === "LEAD" || base === "CONTRIBUTOR";
  const isClusterHead = base === "CLUSTER_HEAD";
  const restrictedPodIds = defaults.restrictedPodIds ?? [];

  return (
    <ActionForm action={action} successMessage="Role updated." onSuccess={onSuccess} className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-gs-gray">Role</label>
        <RoleSelect value={role} onChange={setRole} customRoles={customRoles} className="field" />
      </div>

      {needsCluster && (
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-gs-gray">Cluster</label>
          <Select
            name="clusterId"
            value={clusterId}
            onChange={(e) => setClusterId(e.target.value)}
            required={!clusterOptional}
            className="field"
          >
            {clusterOptional ? (
              <option value="">None — view-only coordinator</option>
            ) : (
              <option value="" disabled>
                Select a cluster
              </option>
            )}
            {clusters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
      )}

      {needsCluster && canHavePod && selectedCluster && selectedCluster.pods.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-gs-gray">Pod</label>
          <Select
            name="podId"
            defaultValue={defaults.podId ?? ""}
            className="field"
          >
            <option value="">No specific pod</option>
            {selectedCluster.pods.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </div>
      )}

      {needsCluster && isClusterHead && selectedCluster && selectedCluster.pods.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-gs-gray">Pod Restriction</label>
          <div className="flex flex-wrap gap-3">
            {selectedCluster.pods.map((p) => (
              <label key={p.id} className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  name="restrictedPodIds"
                  value={p.id}
                  defaultChecked={restrictedPodIds.includes(p.id)}
                />
                {p.name}
              </label>
            ))}
          </div>
        </div>
      )}

      <SaveButton className="btn btn-secondary">
        Save
      </SaveButton>
    </ActionForm>
  );
}
