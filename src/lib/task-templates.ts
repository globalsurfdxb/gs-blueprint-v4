// Task Templates vocabulary, shared by the Settings page, its actions and the "+ Add from templates"
// picker. Pure data and functions — safe to import from client components.

import type { TaskPriority, TaskTemplateFrequency } from "@/generated/prisma/client";

export const FREQUENCY_VALUES = [
  "ONE_TIME",
  "WEEKLY",
  "MONTHLY",
  "QUARTERLY",
  "ONGOING",
  "RECURRING",
  "AS_NEEDED",
] as const satisfies readonly TaskTemplateFrequency[];

export const FREQUENCY_LABEL: Record<TaskTemplateFrequency, string> = {
  ONE_TIME: "One-time",
  WEEKLY: "Weekly",
  MONTHLY: "Monthly",
  QUARTERLY: "Quarterly",
  ONGOING: "Ongoing",
  RECURRING: "Recurring",
  AS_NEEDED: "As needed",
};

export const PRIORITY_VALUES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const satisfies readonly TaskPriority[];

export const PRIORITY_LABEL: Record<TaskPriority, string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  URGENT: "Urgent",
};

export const TEMPLATE_LIMITS = {
  name: 200,
  category: 80,
  owner: 60,
  instructions: 2000,
  /** Most tasks "Add several" takes in one go. */
  bulk: 100,
} as const;

/** The description a task created from a template starts with: its instructions (if any), then a
 * one-line summary of where it came from. */
export function templateTaskDescription(t: {
  category: string;
  frequency: TaskTemplateFrequency;
  defaultOwnerLabel: string | null;
  instructions: string | null;
}) {
  const summary = `${t.category} · ${FREQUENCY_LABEL[t.frequency]}${t.defaultOwnerLabel ? ` · Suggested owner: ${t.defaultOwnerLabel}` : ""}`;
  return t.instructions ? `${t.instructions}\n\n${summary}` : summary;
}

/** A team whose templates a sprint can add from: the group the tasks go into, and the name to show for it. */
export type SprintTemplateTeam = { groupId: string; team: string };

/** The teams behind a sprint's "+ Add from templates" button: every Sprint-enabled group whose team has active
 * templates (`catalogPodIds`). Named by team, or by team and group when one team has two groups on the project. The
 * caller passes only groups the viewer may bulk-create in (canCreateTaskInGroup). Shared by the project's Sprints tab
 * and the Sprints page so both offer the same teams. */
export function sprintTemplateTeams(
  groups: { id: string; name: string; podId: string | null; pod?: { name: string; sprintWorkflowEnabled: boolean } | null }[],
  catalogPodIds: ReadonlySet<string>,
): SprintTemplateTeam[] {
  const eligible = groups.filter((g) => !!g.podId && catalogPodIds.has(g.podId) && g.pod?.sprintWorkflowEnabled);
  return eligible.map((g) => {
    const team = g.pod?.name ?? "Team";
    const shared = eligible.filter((o) => o.podId === g.podId).length > 1;
    return { groupId: g.id, team: shared ? `${team} (${g.name})` : team };
  });
}
