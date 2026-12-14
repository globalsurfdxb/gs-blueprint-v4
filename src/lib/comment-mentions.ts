import "server-only";
import type { Task } from "@/generated/prisma/client";
import { loadUsersForAccessChecks, type CurrentUser } from "@/lib/auth";
import { canViewTask, type ProjectWithGroups } from "@/lib/permissions";
import { ROLE_LABELS, type RoleValue } from "@/lib/user-roles";
import { mapMentionTokens, mentionedIds, mentionToken, type MentionCandidate } from "@/lib/mention-format";

// Who can be @mentioned in a task's comments, and the server-side check of every mention before a comment is saved.
// Rule: only people who can already open the task (canViewTask), so a mention never sends someone to a task they
// can't see. Mentioning someone never widens who can see the task.

/** "Lead · SEO", "Cluster Head · Marketing & Strategy", "Admin": enough to tell two people with similar names apart. */
function describe(user: CurrentUser): string {
  const role = user.roles[0];
  if (!role) return "";
  const label = ROLE_LABELS[role.role as RoleValue] ?? role.role;
  const where = role.pod?.name ?? role.cluster?.name;
  return where ? `${label} · ${where}` : label;
}

/** Everyone, other than `viewerId`, who can open this task, A–Z. */
export async function mentionCandidates(project: ProjectWithGroups, task: Task, viewerId: string): Promise<MentionCandidate[]> {
  const users = await loadUsersForAccessChecks({ id: { not: viewerId } });
  const allowed = await Promise.all(users.map(async (u) => ((await canViewTask(u, project, task)) ? u : null)));
  return allowed
    .filter((u): u is CurrentUser => u !== null)
    .map((u) => ({ id: u.id, name: u.name, detail: describe(u) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Checks every mention in a comment before it is saved. A mention stays only if it names an active person who can
 * open the task (or the author); its shown name is reset to that person's real name, so a hand-made mention can't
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

  const users = await loadUsersForAccessChecks({ id: { in: ids } });
  const valid = new Map<string, string>();
  await Promise.all(
    users.map(async (u) => {
      if (u.id === authorId || (await canViewTask(u, project, task))) valid.set(u.id, u.name);
    }),
  );

  const checked = mapMentionTokens(text, (m) => {
    const name = valid.get(m.id);
    return name !== undefined ? mentionToken({ id: m.id, name }) : `@${m.name}`;
  });
  return { text: checked, mentionedIds: ids.filter((id) => valid.has(id)) };
}
