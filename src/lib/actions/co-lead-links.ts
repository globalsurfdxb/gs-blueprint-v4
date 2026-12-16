"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/permissions";
import { notifyUsers } from "@/lib/notifications";
import { runAction } from "@/lib/run-action";
import { isCoLeadCandidate } from "@/lib/co-leads";
import { canCoLeadWith } from "@/lib/co-lead-links";

// Co-Lead links (LeadCoLeadLink, see co-lead-links.ts): set on the co-Lead's page in Users & Roles. Admin only, like
// every other change made there.

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user)) throw new Error("Only a Super Admin can change co-Lead links.");
  return user;
}

const PERSON = { name: true, isActive: true, roles: { select: { role: true, podId: true, clusterId: true } } } as const;

/** Make `coLeadUserId` a co-Lead of every team the chosen Lead leads in their department, now and later. */
export async function addCoLeadLink(coLeadUserId: string, formData: FormData) {
  return runAction(async () => {
    const admin = await requireAdmin();
    const leadUserId = String(formData.get("leadUserId") ?? "");
    if (!leadUserId) throw new Error("Choose a Lead.");
    if (leadUserId === coLeadUserId) throw new Error("Someone can't co-lead with themselves.");

    const [coLead, lead] = await Promise.all([
      prisma.user.findUnique({ where: { id: coLeadUserId }, select: PERSON }),
      prisma.user.findUnique({
        where: { id: leadUserId },
        select: { ...PERSON, taskGroupsLed: { select: { podId: true, clusterId: true, project: { select: { archivedAt: true } } } } },
      }),
    ]);
    if (!coLead) throw new Error("That person no longer exists.");
    if (!coLead.isActive) throw new Error(`${coLead.name} isn't active, so can't co-lead.`);
    if (!coLead.roles.some((r) => r.role === "LEAD")) throw new Error(`${coLead.name} isn't a Lead, so can't co-lead.`);
    if (!lead || !lead.isActive) throw new Error("Choose an active Lead.");
    if (!coLead.roles.some((c) => lead.roles.some((l) => canCoLeadWith(c, l)))) {
      throw new Error(`${lead.name} isn't a Lead of ${coLead.name}'s department, so ${coLead.name} can't co-lead with them.`);
    }

    const existing = await prisma.leadCoLeadLink.findUnique({
      where: { leadUserId_coLeadUserId: { leadUserId, coLeadUserId } },
    });
    if (existing) throw new Error(`${coLead.name} already co-leads with ${lead.name}.`);

    await prisma.leadCoLeadLink.create({ data: { leadUserId, coLeadUserId, addedById: admin.id } });

    const teams = lead.taskGroupsLed.filter(
      (g) => g.project.archivedAt === null && coLead.roles.some((r) => isCoLeadCandidate(r, g)),
    ).length;
    await notifyUsers([coLeadUserId], {
      type: "PROJECT_ASSIGNED",
      message: `You now co-lead every team ${lead.name} leads (${teams} today), with the same access as ${lead.name}. Teams they take on later are included automatically.`,
    });
    revalidatePath(`/admin/users/${coLeadUserId}`);
    revalidatePath(`/admin/users/${leadUserId}`);
  });
}

/** End a co-Lead link. Their access to that Lead's teams ends on their next page load; per-project co-Lead places stay. */
export async function removeCoLeadLink(coLeadUserId: string, linkId: string, _formData: FormData) {
  return runAction(async () => {
    await requireAdmin();
    const link = await prisma.leadCoLeadLink.findUnique({ where: { id: linkId } });
    if (!link || link.coLeadUserId !== coLeadUserId) throw new Error("That co-Lead link was already removed.");
    await prisma.leadCoLeadLink.delete({ where: { id: linkId } });
    revalidatePath(`/admin/users/${coLeadUserId}`);
    revalidatePath(`/admin/users/${link.leadUserId}`);
  });
}
