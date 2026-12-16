import "server-only";
import { prisma } from "@/lib/prisma";

// Co-Leads (TaskGroupCoLead in schema.prisma): more Leads of the same team on one project, beside its named Lead.
// Access follows from CurrentUser.coLedGroupIds through isLeadOfGroup / ledGroupsWhere; this file is the other half, so
// a co-Lead also HEARS what the named Lead hears — "submitted for review", "handed to your team", "overdue" and the
// other Lead notifications. Leads linked to a Lead in Users & Roles (LeadCoLeadLink, see co-lead-links.ts) are
// co-Leads of all that Lead's teams, and hear them here too.

/** A co-Lead place only counts while the person is active and holds a Lead role (same rule as auth.ts). */
const ACTIVE_LEAD = { isActive: true, roles: { some: { role: "LEAD" as const } } };

type GroupLeads = { id: string; leadUserId: string };

/**
 * Task Group id → everyone who co-leads it: its per-project co-Leads (TaskGroupCoLead), plus the Leads linked to its
 * named Lead (LeadCoLeadLink, set in Users & Roles) who are Leads of the team's department. Active Leads only.
 */
async function coLeadsByGroup(groupIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (groupIds.length === 0) return map;
  const groups = await prisma.taskGroup.findMany({
    where: { id: { in: [...new Set(groupIds)] } },
    select: {
      id: true,
      podId: true,
      clusterId: true,
      coLeads: { where: { user: ACTIVE_LEAD }, select: { userId: true } },
      // Co-Lead links: Leads who co-lead every team this group's named Lead leads.
      lead: {
        select: {
          coLeadLinksAsLead: {
            where: { coLead: ACTIVE_LEAD },
            select: { coLeadUserId: true, coLead: { select: { roles: { select: { role: true, podId: true, clusterId: true } } } } },
          },
        },
      },
    },
  });
  for (const g of groups) {
    const linked = g.lead.coLeadLinksAsLead
      .filter((l) => l.coLead.roles.some((r) => isCoLeadCandidate(r, g)))
      .map((l) => l.coLeadUserId);
    map.set(g.id, [...new Set([...g.coLeads.map((c) => c.userId), ...linked])]);
  }
  return map;
}

/**
 * The named Leads of these Task Groups plus their co-Leads: who a Lead notification about these teams goes to. Pass the
 * person who acted as `exceptId` so a co-Lead isn't told about their own action. The named Leads always come back, so
 * each caller's own rules for them (e.g. skipping a Lead who acted) still apply exactly as before.
 */
export async function withCoLeads(groups: (GroupLeads | null | undefined)[], exceptId?: string): Promise<string[]> {
  const list = groups.filter((g): g is GroupLeads => !!g);
  if (list.length === 0) return [];
  const byGroup = await coLeadsByGroup(list.map((g) => g.id));
  const extra = list.flatMap((g) => byGroup.get(g.id) ?? []).filter((id) => id !== exceptId);
  return [...new Set([...list.map((g) => g.leadUserId), ...extra])];
}

/** The same, read once for a batch job: Task Group id → its co-Leads' ids. */
export async function loadCoLeadMap(groupIds: string[]): Promise<Map<string, string[]>> {
  return coLeadsByGroup(groupIds);
}

/**
 * Can this role make someone a co-Lead of this team: a Lead of the team's own department (its pod; for a legacy pod-less
 * team, a pod-less Lead of its cluster)? Shared by the project page's picker and addCoLead, so they never disagree.
 */
export function isCoLeadCandidate(
  role: { role: string; podId: string | null; clusterId: string | null },
  group: { podId: string | null; clusterId: string | null },
) {
  if (role.role !== "LEAD") return false;
  return group.podId ? role.podId === group.podId : role.podId === null && role.clusterId === group.clusterId;
}
