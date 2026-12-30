import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { isCoLeadCandidate } from "@/lib/co-leads";

// Co-Lead links (LeadCoLeadLink in schema.prisma): one Lead co-leads every team another Lead leads, on every project,
// now and later — set once by an Admin in Users & Roles instead of team by team. A link grants exactly what a
// per-project co-Lead place grants, on each of the Lead's teams in the co-Lead's own department:
//  - access: auth.ts folds those teams into CurrentUser.coLedGroupIds (linkedGroupIds below), which isLeadOfGroup and
//    ledGroupsWhere already read;
//  - notifications: coLeadsByGroup in co-leads.ts adds linked co-Leads to each team's Lead notifications;
//  - the project page lists them under the team's Co-Leads, marked as coming from the link.
// Like a per-project place, it only counts while the co-Lead holds a Lead role.

type RoleScope = { role: string; podId: string | null; clusterId: string | null };
type GroupScope = { id: string; podId: string | null; clusterId: string | null };

/** What getCurrentUser loads for a person's links: every team each linked Lead leads. Spread into ACCESS_INCLUDE. */
export const CO_LEAD_LINKS_INCLUDE = {
  coLeadLinks: {
    select: {
      leadUserId: true,
      lead: {
        select: {
          roles: { select: { role: true, podId: true, clusterId: true } },
          taskGroupsLed: { select: { id: true, podId: true, clusterId: true } },
        },
      },
    },
  },
} satisfies Prisma.UserInclude;

/**
 * The Task Groups a person co-leads through their links: each linked Lead's teams that sit in the person's own
 * department — the same department rule as a per-project co-Lead (isCoLeadCandidate).
 */
export function linkedGroupIds(roles: RoleScope[], links: { lead: { taskGroupsLed: GroupScope[] } }[]): string[] {
  return links
    .flatMap((l) => l.lead.taskGroupsLed)
    .filter((g) => roles.some((r) => isCoLeadCandidate(r, g)))
    .map((g) => g.id);
}

/**
 * The Leads a person covers for through their links, on every project (see CurrentUser.coLeadOf): only while that Lead is
 * still a Lead of the same department, the same test a link must pass when it is added.
 */
export function linkedLeadIds(roles: RoleScope[], links: { leadUserId: string; lead: { roles: RoleScope[] } }[]): string[] {
  return links
    .filter((l) => l.lead.roles.some((leadRole) => roles.some((r) => canCoLeadWith(r, leadRole))))
    .map((l) => l.leadUserId);
}

/**
 * May someone holding `coLeadRole` co-lead with someone holding `leadRole`: both Leads, of the same department (same
 * pod; for a pod-less Lead, a pod-less Lead of the same cluster)? Shared by Users & Roles' picker and addCoLeadLink.
 */
export function canCoLeadWith(coLeadRole: RoleScope, leadRole: RoleScope) {
  return leadRole.role === "LEAD" && isCoLeadCandidate(coLeadRole, { podId: leadRole.podId, clusterId: leadRole.clusterId });
}
