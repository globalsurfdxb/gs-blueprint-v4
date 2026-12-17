import "server-only";
import type { Task } from "@/generated/prisma/client";
import { loadUsersForAccessChecks, type CurrentUser } from "@/lib/auth";
import {
  canViewProject,
  canViewTaskDirectly,
  loadProjectAccessFacts,
  type ProjectAccessFacts,
  type ProjectWithGroups,
} from "@/lib/permissions";
import { roleLabel } from "@/lib/user-roles";
import { mapMentionTokens, mentionedIds, mentionToken, type MentionCandidate } from "@/lib/mention-format";

// Who can be @mentioned in a task's comments, and the server-side check of every mention before a comment is saved.
// Rule: everyone involved in the project, i.e. everyone who can open the project (its teams' Leads, its project team,
// anyone with a task on it, its Account Manager, Admins and the cluster's oversight roles), plus anyone who can already
// open the task. Tagging someone lets them open that task (canViewTask's mention grant), so a mention never sends
// someone to a task they can't see. A person an Admin limited to their own tasks can be tagged only on a task they
// can already open.

/** "Lead · SEO", "Cluster Head · Marketing & Strategy", "Admin": enough to tell two people with similar names apart. */
function describe(user: CurrentUser): string {
  const role = user.roles[0];
  if (!role) return "";
  const label = roleLabel(role);
  const where = role.pod?.name ?? role.cluster?.name;
  return where ? `${label} · ${where}` : label;
}

/** May this person be tagged on this task? See the rule above. */
async function canBeMentioned(user: CurrentUser, project: ProjectWithGroups, task: Task, facts: ProjectAccessFacts) {
  if (await canViewTaskDirectly(user, project, task)) return true;
  return !user.restrictToOwnTasks && (await canViewProject(user, project, facts));
}

/** Everyone, other than `viewerId`, who can be tagged on this task, A–Z. */
export async function mentionCandidates(project: ProjectWithGroups, task: Task, viewerId: string): Promise<MentionCandidate[]> {
  const [users, facts] = await Promise.all([loadUsersForAccessChecks({ id: { not: viewerId } }), loadProjectAccessFacts(project.id)]);
  const allowed = await Promise.all(users.map(async (u) => ((await canBeMentioned(u, project, task, facts)) ? u : null)));
  return allowed
    .filter((u): u is CurrentUser => u !== null)
    .map((u) => ({ id: u.id, name: u.name, detail: describe(u) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Checks every mention in a comment before it is saved. A mention stays only if it names an active person who can be
 * tagged on the task (or the author); its shown name is reset to that person's real name, so a hand-made mention can't
 * pass someone off under another name. Any other mention is saved as plain "@Name" text. Returns the text to save
 * and the people it mentions (in order, author included if they tagged themselves).
 */
export async function resolveMentions(
  text: string,
  project: ProjectWithGroups,
  task: Task,
  authorId: string,
): Promise<{ text: string; mentionedIds: string[] }> {
  const ids = mentionedIds(text);
  if (ids.length === 0) return { text, mentionedIds: [] };

  const [users, facts] = await Promise.all([loadUsersForAccessChecks({ id: { in: ids } }), loadProjectAccessFacts(project.id)]);
  const valid = new Map<string, string>();
  await Promise.all(
    users.map(async (u) => {
      if (u.id === authorId || (await canBeMentioned(u, project, task, facts))) valid.set(u.id, u.name);
    }),
  );

  const checked = mapMentionTokens(text, (m) => {
    const name = valid.get(m.id);
    return name !== undefined ? mentionToken({ id: m.id, name }) : `@${m.name}`;
  });
  return { text: checked, mentionedIds: ids.filter((id) => valid.has(id)) };
}
