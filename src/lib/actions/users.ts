"use server";

import { z } from "zod";
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/permissions";
import { clusterIsOptional, isUnscopedRole } from "@/lib/user-roles";
import { resolveRoleChoice } from "@/lib/access/role-choice";
import { runAction } from "@/lib/run-action";
import type { Prisma } from "@/generated/prisma/client";

/** Users & Roles belongs to the Super Admin alone: a Manager doesn't add, change or remove people. */
async function requireSuperAdmin() {
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user)) {
    throw new Error("Only a Super Admin can manage users.");
  }
  return user;
}

/** The user's one role row (null if they have none). Throws if the user no longer exists. */
async function roleRowOf(userId: string) {
  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { roles: { select: { id: true, role: true } } },
  });
  if (!target) throw new Error("This user no longer exists.");
  return target.roles[0] ?? null;
}

/**
 * There is always at least one active Super Admin. Call inside the transaction that would demote or deactivate
 * `userId`. It locks every active Super Admin's rows first, so two such changes at once run one after the other and
 * the second sees the first.
 */
async function requireAnotherActiveSuperAdmin(tx: Prisma.TransactionClient, userId: string) {
  const active = await tx.$queryRaw<{ id: string }[]>`
    SELECT u.id FROM user_roles r JOIN users u ON u.id = r.user_id
    WHERE r.role = 'ADMIN' AND u.is_active
    FOR UPDATE`;
  if (!active.some((a) => a.id !== userId)) {
    throw new Error("There must always be at least one active Super Admin. Make someone else Super Admin first.");
  }
}

const createUserSchema = z.object({
  name: z.string().min(1, "Name is required."),
  email: z.string().email("Enter a valid email."),
  password: z.string().min(8, "Password must be at least 8 characters."),
  location: z.enum(["DUBAI", "INDIA"]),
  clusterId: z.string().optional(),
  podId: z.string().optional(),
});

export async function createUser(formData: FormData) {
  return runAction(async () => {
  await requireSuperAdmin();

  const parsed = createUserSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
    location: formData.get("location"),
    clusterId: formData.get("clusterId") || undefined,
    podId: formData.get("podId") || undefined,
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");
  }
  // A built-in role, or a custom role — stored as its base role plus the custom role's id. Every cluster/pod
  // rule below follows the base role.
  const { role, customRoleId } = await resolveRoleChoice(formData.get("role"));
  if (!clusterIsOptional(role) && !parsed.data.clusterId) {
    throw new Error("A cluster is required for this role.");
  }

  const existing = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (existing) {
    throw new Error("A user with this email already exists.");
  }

  // Pod restriction (multi-select) only applies to Cluster Head — the checklist is only
  // ever rendered for that role, but guard here too in case of a stale/tampered submit.
  const restrictedPodIds =
    role === "CLUSTER_HEAD" ? formData.getAll("restrictedPodIds").map(String).filter(Boolean) : [];

  // Access comes from the role alone (its permissions and the Permission Sets switched on for it), so a new user is
  // never given sets of their own.
  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const user = await prisma.user.create({
    data: {
      name: parsed.data.name,
      email: parsed.data.email,
      passwordHash,
      location: parsed.data.location,
      roles: {
        create: {
          role,
          customRoleId,
          clusterId: isUnscopedRole(role) ? null : parsed.data.clusterId ?? null,
          podId: parsed.data.podId ?? null,
          ...(restrictedPodIds.length > 0
            ? { restrictedPods: { create: restrictedPodIds.map((podId) => ({ podId })) } }
            : {}),
        },
      },
    },
  });

  revalidatePath("/admin/users");
  redirect(`/admin/users/${user.id}`);
  });
}

const updateUserSchema = z.object({
  name: z.string().min(1, "Name is required."),
  email: z.string().email("Enter a valid email."),
  location: z.enum(["DUBAI", "INDIA"]),
  isActive: z.boolean(),
  restrictToOwnTasks: z.boolean(),
});

const setPasswordSchema = z
  .object({
    newPassword: z.string().min(8, "Password must be at least 8 characters."),
    confirmPassword: z.string().min(1, "Re-enter the new password."),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: "The two passwords don't match.",
    path: ["confirmPassword"],
  });

/**
 * Admin sets a new password for any user — no current password needed, since the point is helping
 * someone who has forgotten theirs. Stored as a bcrypt hash like every other password. The user is
 * not told by the app; the Admin passes the new password on and the user can change it themselves
 * from their profile.
 */
export async function setUserPassword(userId: string, formData: FormData) {
  return runAction(async () => {
    await requireSuperAdmin();

    const parsed = setPasswordSchema.safeParse({
      newPassword: formData.get("newPassword"),
      confirmPassword: formData.get("confirmPassword"),
    });
    if (!parsed.success) {
      throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");
    }

    await roleRowOf(userId);

    const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
    await prisma.user.update({ where: { id: userId }, data: { passwordHash } });

    return { ok: true as const };
  });
}

export async function updateUser(userId: string, formData: FormData) {
  return runAction(async () => {
  await requireSuperAdmin();
  const roleRow = await roleRowOf(userId);

  const parsed = updateUserSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    location: formData.get("location"),
    isActive: formData.get("isActive") === "on",
    restrictToOwnTasks: formData.get("restrictToOwnTasks") === "on",
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");
  }

  const existing = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (existing && existing.id !== userId) {
    throw new Error("A user with this email already exists.");
  }

  await prisma.$transaction(async (tx) => {
    // Deactivating a Super Admin: never the last active one.
    if (roleRow?.role === "ADMIN" && !parsed.data.isActive) await requireAnotherActiveSuperAdmin(tx, userId);
    await tx.user.update({
      where: { id: userId },
      data: parsed.data,
    });
  });

  revalidatePath(`/admin/users/${userId}`);
  revalidatePath("/admin/users");
  });
}

/** Super Admin/Manager/Accountant are never scoped; ACS may have no cluster (coordinator); Cluster Head, Lead and Contributor need
 * one. `role` is the built-in role, or a custom role's base. */
function clusterRuleHolds(role: string, clusterId: string | null) {
  if (isUnscopedRole(role)) return clusterId === null;
  if (role === "ACCOUNT_CLIENT_SERVICES") return true;
  return clusterId !== null;
}

/**
 * Every user holds exactly one role (enforced by a unique constraint on
 * UserRole.userId) — there's no separate add/remove; a user's role is only ever edited
 * in place, here, to keep that invariant from the UI.
 */
export async function changeUserRole(userId: string, userRoleId: string, formData: FormData) {
  return runAction(async () => {
  await requireSuperAdmin();
  const current = await roleRowOf(userId);
  if (!current || current.id !== userRoleId) {
    throw new Error("This user's role has changed since the page was loaded. Reload and try again.");
  }

  const rawClusterId = formData.get("clusterId");
  const rawPodId = formData.get("podId");

  // A built-in role, or a custom role — stored as its base role plus the custom role's id.
  const { role, customRoleId } = await resolveRoleChoice(formData.get("role"));
  const requestedClusterId = rawClusterId ? String(rawClusterId) : null;
  if (!clusterRuleHolds(role, requestedClusterId)) {
    throw new Error(
      "Super Admin, Manager and Accountant can't be scoped to a cluster; Cluster Head, Lead and Contributor each require one.",
    );
  }

  const clusterId = isUnscopedRole(role) ? null : requestedClusterId;
  const podId = rawPodId ? String(rawPodId) : null;

  // Pod restriction (multi-select) only applies to Cluster Head — clear any existing rows
  // first (role edited in place, never a fresh row) and only re-create them if the role
  // being saved is still Cluster Head, so switching away from it drops the restriction too.
  const restrictedPodIds =
    role === "CLUSTER_HEAD" ? formData.getAll("restrictedPodIds").map(String).filter(Boolean) : [];

  await prisma.$transaction(async (tx) => {
    // Moving a Super Admin to another role: never the last active one.
    if (current.role === "ADMIN" && role !== "ADMIN") await requireAnotherActiveSuperAdmin(tx, userId);
    await tx.userRolePod.deleteMany({ where: { userRoleId } });
    await tx.userRole.update({
      where: { id: userRoleId },
      data: {
        role,
        customRoleId,
        clusterId,
        podId,
        ...(restrictedPodIds.length > 0
          ? { restrictedPods: { create: restrictedPodIds.map((podId) => ({ podId })) } }
          : {}),
      },
    });
  });

  revalidatePath(`/admin/users/${userId}`);
  revalidatePath("/admin/roles", "layout");
  });
}

/**
 * Hard-deletes a user. Only allowed when the account has no content tied to it
 * (projects/tasks created, tasks assigned, time logged, comments, attachments, etc.) —
 * deleting a user who has a real footprint would silently destroy other people's
 * project history. Deactivate (the Active checkbox) instead for anyone with history.
 */
export async function deleteUser(
  userId: string,
  _prevState: { error?: string } | undefined,
  _formData: FormData,
): Promise<{ error?: string }> {
  return runAction(async () => {
  const admin = await requireSuperAdmin();
  if (userId === admin.id) {
    return { error: "You can't delete your own account." };
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      _count: {
        select: {
          projectsCreated: true,
          tasksAssigned: true,
          tasksCreated: true,
          timeLogs: true,
          comments: true,
          taskAttachments: true,
          projectAttachments: true,
          studioTicketsRaised: true,
          studioTicketsHandled: true,
          clustersHeaded: true,
          clientsOwned: true,
          taskGroupsLed: true,
          projectsManaged: true,
          projectsTracked: true,
          sprintsCreated: true,
          tasksCalendarApproved: true,
          timeLogsEdited: true,
          taskStatusEvents: true,
          bugImagesAdded: true,
          monthlyBriefsCreated: true,
          projectPagesCreated: true,
        },
      },
      roles: { select: { id: true } },
    },
  });
  if (!user) return { error: "User not found." };

  const hasHistory = Object.values(user._count).some((n) => n > 0);
  if (hasHistory) {
    return {
      error: user.isActive
        ? "This user has projects, tasks, Task Groups, or other activity tied to their account — deactivate them first, then use Reassign & delete to hand their work to another user."
        : "This user has projects, tasks, Task Groups, or other activity tied to their account — use Reassign & delete below to hand their work to another user first.",
    };
  }

  await prisma.$transaction([
    prisma.userRolePod.deleteMany({ where: { userRoleId: { in: user.roles.map((r) => r.id) } } }),
    prisma.userRole.deleteMany({ where: { userId } }),
    prisma.taskGroup.updateMany({ where: { addedById: userId }, data: { addedById: null } }),
    prisma.projectMember.deleteMany({ where: { userId } }),
    prisma.projectMember.updateMany({ where: { addedById: userId }, data: { addedById: null } }),
    prisma.taskGroupCoLead.deleteMany({ where: { userId } }),
    prisma.taskGroupCoLead.updateMany({ where: { addedById: userId }, data: { addedById: null } }),
    prisma.notification.deleteMany({ where: { userId } }),
    prisma.kpiSnapshot.deleteMany({ where: { subjectId: userId } }),
    prisma.user.delete({ where: { id: userId } }),
  ]);

  revalidatePath("/admin/users");
  redirect("/admin/users");
  });
}

/**
 * Hands everything an INACTIVE user owns (projects, Task Groups, tasks, comments, time logs,
 * attachments, etc.) to another active user, then hard-deletes the account. Admin-only.
 * Task Groups are unique per (project, lead): where the target already leads a group in the
 * same project, the tasks are merged into that group and the leaving user's group is removed.
 */
export async function reassignAndDeleteUser(
  userId: string,
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  return runAction(async () => {
  const admin = await requireSuperAdmin();
  const targetId = String(formData.get("targetUserId") ?? "");

  if (userId === admin.id) return { error: "You can't delete your own account." };
  if (!targetId) return { error: "Choose a user to take over this work." };
  if (targetId === userId) return { error: "Choose a different user." };

  const [user, target] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, include: { roles: { select: { id: true } } } }),
    prisma.user.findUnique({ where: { id: targetId } }),
  ]);
  if (!user) return { error: "User not found." };
  if (user.isActive) return { error: "Deactivate this user first (untick Active and save), then reassign and delete." };
  if (!target || !target.isActive) return { error: "The receiving user must be an active user." };

  await prisma.$transaction(
    async (tx) => {
      const groups = await tx.taskGroup.findMany({ where: { leadUserId: userId } });
      for (const group of groups) {
        const existing = await tx.taskGroup.findUnique({
          where: { projectId_leadUserId: { projectId: group.projectId, leadUserId: targetId } },
        });
        if (existing) {
          await tx.task.updateMany({ where: { groupId: group.id }, data: { groupId: existing.id } });
          // The team's co-Leads stay co-Leads of the team it merges into (unless already there, or its Lead).
          const already = await tx.taskGroupCoLead.findMany({ where: { groupId: existing.id }, select: { userId: true } });
          await tx.taskGroupCoLead.updateMany({
            where: { groupId: group.id, userId: { notIn: [targetId, ...already.map((c) => c.userId)] } },
            data: { groupId: existing.id },
          });
          await tx.taskGroup.delete({ where: { id: group.id } });
        } else {
          await tx.taskGroup.update({ where: { id: group.id }, data: { leadUserId: targetId } });
          // The new Lead no longer needs a co-Lead place on it; the other co-Leads stay.
          await tx.taskGroupCoLead.deleteMany({ where: { groupId: group.id, userId: targetId } });
        }
      }

      await tx.taskGroup.updateMany({ where: { addedById: userId }, data: { addedById: targetId } });
      await tx.project.updateMany({ where: { createdById: userId }, data: { createdById: targetId } });
      await tx.project.updateMany({ where: { accountManagerId: userId }, data: { accountManagerId: targetId } });
      await tx.project.updateMany({ where: { dependencyTrackerId: userId }, data: { dependencyTrackerId: targetId } });
      await tx.monthlyBrief.updateMany({ where: { createdById: userId }, data: { createdById: targetId } });
      await tx.sprint.updateMany({ where: { createdById: userId }, data: { createdById: targetId } });
      await tx.projectAttachment.updateMany({ where: { addedById: userId }, data: { addedById: targetId } });
      await tx.task.updateMany({ where: { assignedToId: userId }, data: { assignedToId: targetId } });
      await tx.task.updateMany({ where: { createdById: userId }, data: { createdById: targetId } });
      await tx.task.updateMany({ where: { calendarApprovedById: userId }, data: { calendarApprovedById: targetId } });
      await tx.taskStatusEvent.updateMany({ where: { changedById: userId }, data: { changedById: targetId } });
      await tx.bugImage.updateMany({ where: { addedById: userId }, data: { addedById: targetId } });
      await tx.taskAttachment.updateMany({ where: { addedById: userId }, data: { addedById: targetId } });
      await tx.timeLog.updateMany({ where: { userId }, data: { userId: targetId } });
      await tx.timeLog.updateMany({ where: { editedById: userId }, data: { editedById: targetId } });
      await tx.comment.updateMany({ where: { authorId: userId }, data: { authorId: targetId } });
      await tx.studioTicket.updateMany({ where: { raisedById: userId }, data: { raisedById: targetId } });
      await tx.studioTicket.updateMany({ where: { assignedStudioUserId: userId }, data: { assignedStudioUserId: targetId } });
      await tx.client.updateMany({ where: { accountOwnerId: userId }, data: { accountOwnerId: targetId } });
      await tx.cluster.updateMany({ where: { clusterHeadId: userId }, data: { clusterHeadId: targetId } });

      // Team memberships belong to the person, not the work: drop theirs, keep the ones they added.
      await tx.projectMember.deleteMany({ where: { userId } });
      await tx.projectPage.updateMany({ where: { createdById: userId }, data: { createdById: targetId } });
      await tx.projectMember.updateMany({ where: { addedById: userId }, data: { addedById: targetId } });
      // So are their co-Lead places on other people's teams: drop them (whoever manages those teams re-adds anyone
      // needed), and keep the ones they set up for others.
      await tx.taskGroupCoLead.deleteMany({ where: { userId } });
      await tx.taskGroupCoLead.updateMany({ where: { addedById: userId }, data: { addedById: targetId } });

      await tx.notification.deleteMany({ where: { userId } });
      // KPI figures describe the person, so they go with the account rather than to whoever takes over the work.
      await tx.kpiSnapshot.deleteMany({ where: { subjectId: userId } });
      await tx.userRolePod.deleteMany({ where: { userRoleId: { in: user.roles.map((r) => r.id) } } });
      await tx.userRole.deleteMany({ where: { userId } });
      await tx.user.delete({ where: { id: userId } });
    },
    { timeout: 30000 },
  );

  revalidatePath("/admin/users");
  redirect("/admin/users");
  });
}
