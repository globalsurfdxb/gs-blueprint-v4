import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { resolvePermissions } from "@/lib/access/roles";
import { loadRoleGrants } from "@/lib/access/role-grants";
import type { Prisma } from "@/generated/prisma/client";
import { CO_LEAD_LINKS_INCLUDE, linkedGroupIds, linkedLeadIds } from "@/lib/co-lead-links";

export async function verifyCredentials(email: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.isActive) return null;

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) return null;

  return user;
}

/** What a user is loaded with to run permission checks on them: their role, with its cluster, pod, pod restriction
 * and custom role, and the project teams they co-lead (per project, and through co-Lead links). */
const ACCESS_INCLUDE = {
  roles: {
    include: {
      cluster: true,
      pod: true,
      restrictedPods: { select: { podId: true } },
      customRole: { select: { name: true, permissions: { select: { permission: true } } } },
    },
  },
  taskGroupsCoLed: { select: { groupId: true, group: { select: { leadUserId: true, projectId: true } } } },
  ...CO_LEAD_LINKS_INCLUDE,
} satisfies Prisma.UserInclude;
type AccessUserRow = Prisma.UserGetPayload<{ include: typeof ACCESS_INCLUDE }>;

function toAccessUser(user: AccessUserRow, grants: Awaited<ReturnType<typeof loadRoleGrants>>) {
  // Flat, account-level permissions: what the user's role grants (a custom role's own permissions, or the
  // built-in role's, plus the Permission Sets switched on for that role — Admin → Roles & Permissions), with any
  // stale key dropped. Access comes from the role alone. Admin needs none — isAdmin passes every check on its own.
  const grantedPermissions = resolvePermissions(user.roles, grants.rolePermissionRows, grants.roleSetLinks);

  // The project teams this person co-leads beside the team's named Lead (TaskGroupCoLead). isLeadOfGroup and
  // ledGroupsWhere read this, so a co-Lead passes every "Lead of this group" check the named Lead does. It only counts
  // while they hold a Lead role: should their role change, their co-Lead places stop with it. Co-Lead links (Users &
  // Roles: co-lead every team another Lead leads) add that Lead's teams in this person's department.
  const { taskGroupsCoLed, coLeadLinks, ...row } = user;
  const holdsLeadRole = user.roles.some((r) => r.role === "LEAD");
  const coLedGroupIds = holdsLeadRole
    ? [...new Set([...taskGroupsCoLed.map((c) => c.groupId), ...linkedGroupIds(user.roles, coLeadLinks)])]
    : [];

  // The Leads this person co-leads with, whose own tasks (created by or assigned to that Lead, in any team) they handle
  // as that Lead does: see coversPerson in permissions.ts. A co-Lead link covers every project (projectIds null); a
  // per-project co-Lead place covers that project only. Empty for someone an Admin limited to their own tasks.
  const coLeadOf: { leadUserId: string; projectIds: string[] | null }[] = [];
  if (holdsLeadRole && !user.restrictToOwnTasks) {
    const linked = linkedLeadIds(user.roles, coLeadLinks);
    for (const leadUserId of linked) coLeadOf.push({ leadUserId, projectIds: null });
    const perLead = new Map<string, string[]>();
    for (const { group } of taskGroupsCoLed) {
      if (group.leadUserId === user.id || linked.includes(group.leadUserId)) continue;
      perLead.set(group.leadUserId, [...(perLead.get(group.leadUserId) ?? []), group.projectId]);
    }
    for (const [leadUserId, projectIds] of perLead) coLeadOf.push({ leadUserId, projectIds });
  }

  // Empty restrictedPodIds means full-cluster access — the default for an unrestricted
  // Cluster Head (and meaningless for every other role, which is never pod-restricted).
  return {
    ...row,
    roles: user.roles.map((r) => ({ ...r, restrictedPodIds: r.restrictedPods.map((rp) => rp.podId) })),
    grantedPermissions,
    coLedGroupIds,
    coLeadOf,
  };
}

// Cached per-request: cheap to call from multiple server components/route handlers.
export const getCurrentUser = cache(async () => {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const session = await verifySessionToken(token);
  if (!session) return null;

  // What each role grants is tiny (see loadRoleGrants), so it is read whole, in parallel with the user,
  // rather than after it.
  const [user, grants] = await Promise.all([
    prisma.user.findUnique({ where: { id: session.userId }, include: ACCESS_INCLUDE }),
    loadRoleGrants(),
  ]);
  if (!user || !user.isActive) return null;
  return toAccessUser(user, grants);
});

export type CurrentUser = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

/**
 * Other people, loaded exactly as getCurrentUser loads the signed-in one, so the same permission checks can be run
 * on them (e.g. "could this person open this task?" before they can be @mentioned on it). Active users only. Never
 * send these objects to the browser: they carry the full user row.
 */
export async function loadUsersForAccessChecks(where: Prisma.UserWhereInput): Promise<CurrentUser[]> {
  const [users, grants] = await Promise.all([
    prisma.user.findMany({ where: { AND: [where, { isActive: true }] }, include: ACCESS_INCLUDE }),
    loadRoleGrants(),
  ]);
  return users.map((u) => toAccessUser(u, grants));
}
