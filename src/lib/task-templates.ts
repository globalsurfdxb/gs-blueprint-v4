// Task Templates vocabulary, shared by the Settings page, its actions and the "+ Add from templates"
// picker. Pure data and functions — safe to import from client components.

export const TEMPLATE_LIMITS = {
  /** The template's name: a sprint's name when it starts one (Sprint names hold 120), the main task's otherwise. */
  name: 120,
  /** One sub-task's name. */
  item: 200,
  /** Most sub-tasks one template holds. */
  items: 50,
} as const;

/** Clean a template's sub-task names: trimmed, blanks and repeats (ignoring case) dropped, order kept. */
export function cleanItemNames(raw: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of raw) {
    const name = value.trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
  }
  return out;
}

/** The description of the main task a template creates: where it came from. */
export function templateTaskDescription(t: { name: string }) {
  return `Added from the "${t.name}" template.`;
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
