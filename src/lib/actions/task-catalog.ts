"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { canCreateTaskInGroup } from "@/lib/permissions";
import { notifyUsers } from "@/lib/notifications";
import { runAction } from "@/lib/run-action";
import type { Prisma, TaskTemplateFrequency } from "@/generated/prisma/client";

// Task Catalog (SEO playbook, v1.30). A reusable, per-discipline library of standard tasks that an
// authorized creator picks from to bulk-create real Tasks into a project's Task Group (optionally
// straight into a Sprint). Creation authority is the SAME gate as any other task creation
// (canCreateTaskInGroup) — this never widens who may create work, it just saves typing.

const FREQUENCY_LABEL: Record<TaskTemplateFrequency, string> = {
  ONE_TIME: "One-time",
  WEEKLY: "Weekly",
  MONTHLY: "Monthly",
  QUARTERLY: "Quarterly",
  ONGOING: "Ongoing",
  RECURRING: "Recurring",
  AS_NEEDED: "As needed",
};

// The team's own owner label that maps to an actual app user: the target group's Lead. Every other
// label (SEO Executive, Technical SEO, …) is advisory only and leaves the task unassigned.
const LEAD_OWNER_LABEL = "SEO Team Lead";

export type CatalogTemplate = {
  id: string;
  category: string;
  name: string;
  frequency: TaskTemplateFrequency;
  frequencyLabel: string;
  defaultOwnerLabel: string | null;
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  /** The group already has an open (not Completed) task from this catalog entry, so it can't be added again yet. */
  alreadyAdded: boolean;
};

/** Catalog entries that already have an open task in this group. A completed one doesn't count, so recurring work
 * (monthly, quarterly, …) can be added again once the previous round is done. */
async function openTemplateIdsInGroup(groupId: string, db: Prisma.TransactionClient = prisma) {
  const open = await db.task.findMany({
    where: { groupId, sourceTemplateId: { not: null }, status: { not: "COMPLETED" } },
    select: { sourceTemplateId: true },
    distinct: ["sourceTemplateId"],
  });
  return new Set(open.map((t) => t.sourceTemplateId!));
}

export type CatalogOptions = {
  groupId: string;
  groupName: string;
  podName: string;
  leadName: string;
  sprintWorkflowEnabled: boolean;
  templates: CatalogTemplate[];
  sprints: { id: string; name: string; status: string }[];
};

/**
 * Read-side for the catalog picker on a given Task Group: the active templates for that group's
 * discipline (pod), plus the project's open sprints (when the discipline has Sprint Workflow on).
 * Only returned to someone who may actually create tasks in the group.
 */
export async function getCatalogOptions(groupId: string) {
  return runAction(async (): Promise<CatalogOptions> => {
    const user = await getCurrentUser();
    if (!user) throw new Error("Your session has expired. Please sign in again.");

    const group = await prisma.taskGroup.findUnique({
      where: { id: groupId },
      include: {
        lead: { select: { name: true } },
        pod: { select: { name: true, sprintWorkflowEnabled: true } },
        project: {
          include: { taskGroups: { include: { pod: { select: { name: true, sprintWorkflowEnabled: true } } } } },
        },
      },
    });
    if (!group) throw new Error("This Task Group no longer exists.");
    if (!group.podId) throw new Error("This Task Group has no discipline, so it has no task catalog.");
    if (!canCreateTaskInGroup(user, group.project)) {
      throw new Error("You don't have permission to add tasks to this group.");
    }

    const [templates, openTemplateIds] = await Promise.all([
      prisma.taskTemplate.findMany({
        where: { podId: group.podId, active: true },
        orderBy: [{ category: "asc" }, { sortOrder: "asc" }],
      }),
      openTemplateIdsInGroup(group.id),
    ]);

    const sprintWorkflowEnabled = !!group.pod?.sprintWorkflowEnabled;
    const sprints = sprintWorkflowEnabled
      ? await prisma.sprint.findMany({
          where: { projectId: group.projectId, status: { not: "COMPLETED" } },
          orderBy: [{ status: "asc" }, { startDate: "asc" }],
          select: { id: true, name: true, status: true },
        })
      : [];

    return {
      groupId: group.id,
      groupName: group.name,
      podName: group.pod?.name ?? "",
      leadName: group.lead.name,
      sprintWorkflowEnabled,
      templates: templates.map((t) => ({
        id: t.id,
        category: t.category,
        name: t.name,
        frequency: t.frequency,
        frequencyLabel: FREQUENCY_LABEL[t.frequency],
        defaultOwnerLabel: t.defaultOwnerLabel,
        priority: t.priority,
        alreadyAdded: openTemplateIds.has(t.id),
      })),
      sprints,
    };
  });
}

const addSchema = z.object({
  groupId: z.string().min(1),
  sprintId: z.string().nullish(),
  templateIds: z.array(z.string().min(1)).min(1, "Pick at least one task."),
});

/**
 * Bulk-create tasks from catalog entries into a group (optionally straight into a Sprint). Each
 * created task is an ordinary Task — status New, priority from the template, due on the sprint's end
 * date (or a week out when there's no sprint), assigned to the group's Lead only when the template's
 * owner is "SEO Team Lead" (everything else is left for the Lead to allocate). Fully independent of
 * the template afterwards (source_template_id is traceability only).
 */
export async function addTasksFromCatalog(input: {
  groupId: string;
  sprintId: string | null;
  templateIds: string[];
}) {
  return runAction(async () => {
    const user = await getCurrentUser();
    if (!user) throw new Error("Your session has expired. Please sign in again.");

    const parsed = addSchema.safeParse(input);
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");

    const group = await prisma.taskGroup.findUnique({
      where: { id: parsed.data.groupId },
      include: {
        pod: { select: { name: true, sprintWorkflowEnabled: true } },
        project: {
          include: { taskGroups: { include: { pod: { select: { name: true, sprintWorkflowEnabled: true } } } } },
        },
      },
    });
    if (!group) throw new Error("This Task Group no longer exists.");
    if (!group.podId) throw new Error("This Task Group has no discipline, so it has no task catalog.");
    if (!canCreateTaskInGroup(user, group.project)) {
      throw new Error("You don't have permission to add tasks to this group.");
    }

    // Sprint target (optional). Same rule as single task creation: the discipline must have Sprint
    // Workflow on and the sprint must belong to this project. Never a workflow gate — a planning field.
    const sprintId = parsed.data.sprintId || null;
    let sprintEnd: Date | null = null;
    if (sprintId) {
      if (!group.pod?.sprintWorkflowEnabled) throw new Error("Sprint Workflow isn't enabled for this discipline.");
      const sprint = await prisma.sprint.findUnique({
        where: { id: sprintId },
        select: { projectId: true, endDate: true },
      });
      if (!sprint || sprint.projectId !== group.projectId) throw new Error("That Sprint doesn't belong to this project.");
      sprintEnd = sprint.endDate;
    }

    // Only templates from THIS group's discipline, and only active ones.
    const requested = await prisma.taskTemplate.findMany({
      where: { id: { in: parsed.data.templateIds }, podId: group.podId, active: true },
    });
    if (requested.length === 0) throw new Error("None of the selected tasks are available for this discipline.");

    // Due date: the sprint's end, or a week out when there's no sprint. The Lead can adjust per task.
    const dueDate =
      sprintEnd ??
      (() => {
        const t = new Date();
        return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 7));
      })();

    // Never duplicate work already open in this group. The picker marks those entries, but it can be stale (someone
    // else may have added them since it opened), so the check is repeated here — under a lock on the group's row, so
    // two catalog adds to the same group run one after the other and the second sees what the first created.
    const templates = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "task_groups" WHERE "id" = ${group.id} FOR UPDATE`;
      const openTemplateIds = await openTemplateIdsInGroup(group.id, tx);
      const toCreate = requested.filter((t) => !openTemplateIds.has(t.id));
      if (toCreate.length === 0) {
        throw new Error(
          requested.length === 1
            ? "That task is already open in this group."
            : "All of the selected tasks are already open in this group.",
        );
      }
      await tx.task.createMany({
        data: toCreate.map((t) => ({
          projectId: group.projectId,
          groupId: group.id,
          name: t.name,
          description: `${t.category} · ${FREQUENCY_LABEL[t.frequency]}${t.defaultOwnerLabel ? ` · Suggested owner: ${t.defaultOwnerLabel}` : ""}`,
          priority: t.priority,
          dueDate,
          assignedToId: t.defaultOwnerLabel === LEAD_OWNER_LABEL ? group.leadUserId : null,
          sprintId,
          sourceTemplateId: t.id,
          createdById: user.id,
        })),
      });
      return toCreate;
    });
    const skipped = requested.length - templates.length;

    // One summary notification to the group's Lead (unless they're the one who added them).
    if (group.leadUserId !== user.id) {
      await notifyUsers([group.leadUserId], {
        type: "TASK_ASSIGNED",
        message: `${user.name} added ${templates.length} ${group.pod?.name ?? ""} task${templates.length === 1 ? "" : "s"} from the catalog to your group${sprintId ? " (in a sprint)" : ""}.`,
        relatedProjectId: group.projectId,
      });
    }

    revalidatePath(`/projects/${group.projectId}`);
    return { ok: true as const, created: templates.length, skipped };
  });
}
