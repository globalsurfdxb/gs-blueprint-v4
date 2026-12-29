"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import {
  canCreateUrgentCalendarTask,
  canManageContentCalendar,
  canViewContentCalendar,
  SOCIAL_MEDIA_POD_NAME,
  CONTENT_POD_NAME,
  DESIGN_POD_NAME,
} from "@/lib/permissions";
import { formatDate } from "@/lib/format";
import { notifyUsers } from "@/lib/notifications";
import { withCoLeads } from "@/lib/co-leads";
import { getLocalDateString } from "@/lib/timezone";
import { runAction } from "@/lib/run-action";
import { ARABIC_STATUSES, type ArabicStatus } from "@/lib/arabic-content";
import {
  CALENDAR_WORKFLOWS,
  calendarDueDate,
  startsContent,
  startsDesign,
} from "@/lib/calendar-workflow";

const calendarEntrySchema = z.object({
  publishDate: z.string().min(1, "Publish Date is required."),
  title: z.string().min(1, "Topic/Title is required."),
  contentTypeId: z.string().min(1, "Content Type is required."),
  description: z.string().optional(),
  workflow: z.enum(CALENDAR_WORKFLOWS, { message: "Choose how this post is produced." }).default("CONTENT_THEN_DESIGN"),
});

/**
 * Adding a calendar entry creates its production task(s), according to the chosen workflow (see calendar-workflow.ts):
 *  - Content → Design (default): a Content task, due Publish Date − Content Lead Time. Design's task is created later,
 *    when the Social Media Lead approves the Content work (approveCalendarHandoffToDesign).
 *  - Content + Design: a Content task and a Design task at once (each due Publish Date − its own lead time), linked as
 *    a pair so the entry stays one post.
 *  - Design only: a single Design task, due Publish Date − Design Lead Time.
 * Any Publish Date from today onwards is allowed; when it is closer than the lead time, the task is due today instead.
 * The Social Media Lead plans the calendar and owns the Monthly Brief, but the tasks live in the project's Content /
 * Design Task Groups — unassigned, so each group's own Lead delegates via the existing Assign flow, the same as
 * receiving any other cross-team hand-off.
 */
export async function createCalendarEntry(projectId: string, formData: FormData) {
  return runAction(async () => {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in.");

  const socialMediaGroup = await prisma.taskGroup.findFirst({
    where: { projectId, pod: { name: SOCIAL_MEDIA_POD_NAME } },
  });
  if (!canManageContentCalendar(user, socialMediaGroup)) {
    throw new Error("Only this project's Social Media Lead (or Admin) can add to the Content Calendar.");
  }
  if (!socialMediaGroup) {
    throw new Error("No Social Media Task Group is attached to this project yet.");
  }

  const parsed = calendarEntrySchema.safeParse({
    publishDate: formData.get("publishDate"),
    title: formData.get("title"),
    contentTypeId: formData.get("contentTypeId"),
    description: String(formData.get("description") ?? "").trim() || undefined,
    workflow: String(formData.get("workflow") ?? "") || undefined,
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");
  }
  const workflow = parsed.data.workflow;
  const needsContent = startsContent(workflow);
  const needsDesign = startsDesign(workflow);

  const [contentGroup, designGroup] = await Promise.all([
    needsContent ? prisma.taskGroup.findFirst({ where: { projectId, pod: { name: CONTENT_POD_NAME } } }) : null,
    needsDesign ? prisma.taskGroup.findFirst({ where: { projectId, pod: { name: DESIGN_POD_NAME } } }) : null,
  ]);
  if (needsContent && !contentGroup) {
    throw new Error("No Content Task Group is attached to this project yet — attach one, or choose Design only.");
  }
  if (needsDesign && !designGroup) {
    throw new Error("No Design Task Group is attached to this project yet — attach one before adding a post for Design.");
  }

  const contentType = await prisma.contentType.findUnique({ where: { id: parsed.data.contentTypeId } });
  if (!contentType) throw new Error("Content Type not found.");

  const publishDate = new Date(parsed.data.publishDate);
  if (Number.isNaN(publishDate.getTime())) throw new Error("Enter a valid Publish Date.");
  // Short notice is allowed, the past isn't. Checked in the user's own local day, same as every other date comparison
  // in the app (see daysOverdue).
  const todayStr = getLocalDateString(user.location, new Date());
  if (publishDate.toISOString().slice(0, 10) < todayStr) throw new Error("The Publish Date can't be in the past.");
  const contentDueDate = calendarDueDate(publishDate, contentType.contentLeadTimeDays, todayStr);
  const designDueDate = calendarDueDate(publishDate, contentType.designLeadTimeDays, todayStr);

  const monthlyBrief = await prisma.monthlyBrief.findUnique({
    where: {
      projectId_month_year: { projectId, month: publishDate.getMonth() + 1, year: publishDate.getFullYear() },
    },
  });

  const shared = {
    projectId,
    name: parsed.data.title,
    description: parsed.data.description ?? null,
    publishDate,
    contentTypeId: contentType.id,
    monthlyBriefId: monthlyBrief?.id,
    calendarWorkflow: workflow,
    arabicContentStatus: formData.get("arabic") === "on" ? ("NOT_REQUESTED" as const) : null,
    createdById: user.id,
    // Unassigned — each group's own Lead delegates via the existing assign flow.
    assignedToId: null,
  };

  // One transaction, so a "Content + Design" post never ends up with only one half.
  const { contentTask, designTask } = await prisma.$transaction(async (tx) => {
    const contentTask = needsContent
      ? await tx.task.create({ data: { ...shared, groupId: contentGroup!.id, dueDate: contentDueDate } })
      : null;
    const designTask = needsDesign
      ? await tx.task.create({
          data: { ...shared, groupId: designGroup!.id, dueDate: designDueDate, pairedContentTaskId: contentTask?.id ?? null },
        })
      : null;
    return { contentTask, designTask };
  });

  if (contentTask && contentGroup) {
    await notifyUsers((await withCoLeads([contentGroup], user.id)).filter((id) => id !== user.id), {
      type: "TASK_ASSIGNED",
      message: designTask
        ? `A new Content Calendar entry "${contentTask.name}" was added to your Content group — Design is working on it at the same time.`
        : `A new Content Calendar entry "${contentTask.name}" was added to your Content group.`,
      relatedTaskId: contentTask.id,
      relatedProjectId: projectId,
    });
  }
  if (designTask && designGroup) {
    await notifyUsers((await withCoLeads([designGroup], user.id)).filter((id) => id !== user.id), {
      type: "TASK_ASSIGNED",
      message: contentTask
        ? `A new Content Calendar entry "${designTask.name}" was added to your Design group — Content is working on it at the same time.`
        : `A new Content Calendar entry "${designTask.name}" (Design only) was added to your Design group.`,
      relatedTaskId: designTask.id,
      relatedProjectId: projectId,
    });
  }

  revalidatePath(`/content-calendar/${projectId}`);
  revalidatePath(`/projects/${projectId}`);
  return (contentTask ?? designTask)!;
  });
}

/** The tasks that make up one calendar entry: the task itself plus, for a "Content + Design" post, its twin. */
async function loadEntryTasks(taskId: string) {
  const include = {
    contentType: true,
    group: { select: { id: true, leadUserId: true, pod: { select: { name: true } } } },
  } as const;
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: { ...include, pairedContentTask: { include }, pairedDesignTask: { include } },
  });
  if (!task) return null;
  const twin = task.pairedContentTask ?? task.pairedDesignTask;
  return { task, entryTasks: twin ? [task, twin] : [task] };
}

const urgentTaskSchema = z.object({
  title: z.string().trim().min(1, "Topic/Title is required."),
  publishDate: z.string().min(1, "Publish Date is required."),
  contentTypeId: z.string().optional(),
  description: z.string().optional(),
});

/**
 * An urgent task raised from the Content Calendar by the overseeing Social Media Cluster Head (or Admin). Unlike a
 * regular entry it is due on its Publish Date (no Content Type lead time) and can go to several teams at once: one task per chosen
 * team (Content and/or Design), assigned straight to that team's Lead (never a contributor; the Lead routes it from
 * there). Every task is flagged urgent, so the Content Calendar tags it, and the project's Social Media Lead is told
 * so she can follow it.
 */
export async function createUrgentCalendarTask(projectId: string, formData: FormData) {
  return runAction(async () => {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not signed in.");

    const socialMediaGroup = await prisma.taskGroup.findFirst({
      where: { projectId, pod: { name: SOCIAL_MEDIA_POD_NAME } },
    });
    if (!canCreateUrgentCalendarTask(user, socialMediaGroup)) {
      throw new Error("Only the Social Media Cluster Head (or Admin) can add urgent tasks.");
    }

    const parsed = urgentTaskSchema.safeParse({
      title: formData.get("title"),
      publishDate: formData.get("publishDate"),
      contentTypeId: String(formData.get("contentTypeId") ?? "") || undefined,
      description: String(formData.get("description") ?? "").trim() || undefined,
    });
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");

    const groupIds = Array.from(new Set(formData.getAll("groupId").map(String).filter(Boolean)));
    if (groupIds.length === 0) throw new Error("Choose at least one team (Content or Design).");

    const groups = await prisma.taskGroup.findMany({
      where: { id: { in: groupIds }, projectId, pod: { name: { in: [CONTENT_POD_NAME, DESIGN_POD_NAME] } } },
      include: { pod: { select: { name: true } } },
    });
    if (groups.length !== groupIds.length) throw new Error("One of the chosen teams isn't attached to this project.");

    const publishDate = new Date(parsed.data.publishDate);
    // One date: an urgent task is due on the day it is published.
    const dueDate = publishDate;
    if (Number.isNaN(publishDate.getTime())) throw new Error("Enter a valid Publish Date.");
    const todayStr = getLocalDateString(user.location, new Date());
    if (publishDate.toISOString().slice(0, 10) < todayStr) throw new Error("The Publish Date can't be in the past.");

    if (parsed.data.contentTypeId) {
      const ct = await prisma.contentType.findUnique({ where: { id: parsed.data.contentTypeId }, select: { id: true } });
      if (!ct) throw new Error("Content Type not found.");
    }

    // Urgent work goes straight to each team's Lead (never to a contributor): the Lead decides who picks it up.
    const monthlyBrief = await prisma.monthlyBrief.findUnique({
      where: {
        projectId_month_year: { projectId, month: publishDate.getUTCMonth() + 1, year: publishDate.getUTCFullYear() },
      },
    });

    const created = await prisma.$transaction(
      groups.map((g) =>
        prisma.task.create({
          data: {
            projectId,
            groupId: g.id,
            name: parsed.data.title,
            description: parsed.data.description ?? null,
            dueDate,
            publishDate,
            contentTypeId: parsed.data.contentTypeId ?? null,
            monthlyBriefId: monthlyBrief?.id ?? null,
            priority: "URGENT",
            isUrgent: true,
            createdById: user.id,
            assignedToId: g.leadUserId,
          },
        }),
      ),
    );

    // Each team Lead hears about their task straight away.
    for (const [i, task] of created.entries()) {
      const g = groups[i];
      await notifyUsers([g.leadUserId].filter((id) => id !== user.id), {
        type: "TASK_ASSIGNED",
        message: `Urgent task "${task.name}" was assigned to you for your ${g.pod?.name ?? "team"} team by ${user.name} — due ${formatDate(task.dueDate)}.`,
        relatedTaskId: task.id,
        relatedProjectId: projectId,
      });
    }
    // ...and the project's Social Media Lead can follow it.
    await notifyUsers((await withCoLeads([socialMediaGroup], user.id)).filter((id) => id !== user.id), {
      type: "TASK_ASSIGNED",
      message: `${user.name} raised an urgent task "${parsed.data.title}" for ${groups.map((g) => g.pod?.name).join(" + ")}.`,
      relatedTaskId: created[0].id,
      relatedProjectId: projectId,
    });

    revalidatePath(`/content-calendar/${projectId}`);
    revalidatePath(`/projects/${projectId}`);
    revalidatePath("/my-tasks");
    revalidatePath("/");
    return created[0];
  });
}

const updateDateSchema = z.object({
  publishDate: z.string().min(1, "Publish Date is required."),
});

/**
 * Reschedule an existing calendar entry's Publish Date. Same authority (the project's Social
 * Media Lead, or Admin) and the same date rule as creating one (today or later) — each task's
 * Due Date is recomputed from the new date with its own team's lead time (both halves of a
 * "Content + Design" post move together), and the entry is re-linked to the destination
 * month's Monthly Brief. Locked once any of its tasks is Completed (its date is then fixed).
 */
export async function updateCalendarEntryDate(projectId: string, taskId: string, formData: FormData) {
  return runAction(async () => {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in.");

  const socialMediaGroup = await prisma.taskGroup.findFirst({
    where: { projectId, pod: { name: SOCIAL_MEDIA_POD_NAME } },
  });
  if (!canManageContentCalendar(user, socialMediaGroup)) {
    throw new Error("Only this project's Social Media Lead (or Admin) can change a calendar entry's date.");
  }

  const loaded = await loadEntryTasks(taskId);
  const task = loaded?.task;
  if (!loaded || !task || task.projectId !== projectId || !task.contentTypeId || !task.publishDate || !task.contentType) {
    throw new Error("Calendar entry not found.");
  }
  const contentType = task.contentType;
  // Editable while the post is still in production; locked once any of its tasks is Completed (produced, and for the
  // Content → Design chain handed off). A "Content + Design" pair moves together, so both halves must still be open.
  if (loaded.entryTasks.some((t) => t.status === "COMPLETED")) {
    throw new Error("This post has been produced (or part of it has) — its Publish Date can no longer be changed.");
  }
  const todayStr = getLocalDateString(user.location, new Date());

  const parsed = updateDateSchema.safeParse({ publishDate: formData.get("publishDate") });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");
  }

  const publishDate = new Date(parsed.data.publishDate);
  if (Number.isNaN(publishDate.getTime())) throw new Error("Enter a valid Publish Date.");
  if (publishDate.toISOString().slice(0, 10) < todayStr) throw new Error("The Publish Date can't be in the past.");
  // Each task is due its own team's lead time before publish (Design tasks use the Design lead time), today at the earliest.
  const updates = loaded.entryTasks.map((t) => {
    const isDesign = t.group?.pod?.name === DESIGN_POD_NAME;
    const leadDays = isDesign ? contentType.designLeadTimeDays : contentType.contentLeadTimeDays;
    return { t, dueDate: calendarDueDate(publishDate, leadDays, todayStr) };
  });

  // Re-link to the destination month's brief (or clear it if that month has none yet).
  const monthlyBrief = await prisma.monthlyBrief.findUnique({
    where: {
      projectId_month_year: { projectId, month: publishDate.getMonth() + 1, year: publishDate.getFullYear() },
    },
  });

  await prisma.$transaction(
    updates.map(({ t, dueDate }) =>
      prisma.task.update({
        where: { id: t.id },
        data: { publishDate, dueDate, monthlyBriefId: monthlyBrief?.id ?? null },
      }),
    ),
  );

  // Let each team know its deadline moved.
  for (const { t, dueDate } of updates) {
    await notifyUsers([...(await withCoLeads([t.group], user.id)), t.assignedToId].filter((id): id is string => !!id && id !== user.id), {
      type: "TASK_ASSIGNED",
      message: `Publish Date for "${t.name}" changed — new Due Date is ${formatDate(dueDate)}.`,
      relatedTaskId: t.id,
      relatedProjectId: projectId,
    });
  }

  revalidatePath(`/content-calendar/${projectId}`);
  revalidatePath(`/projects/${projectId}`);
  for (const { t } of updates) revalidatePath(`/projects/${projectId}/tasks/${t.id}`);
  });
}

const updateTitleSchema = z.object({
  title: z.string().min(1, "Topic/Title is required."),
});

/**
 * Edit a calendar entry's Topic/Title. Open to anyone who can view the calendar — the Social
 * Media Lead, Admin, and the overseeing Cluster Head (Ashna) — while the entry is still in
 * production. Locked once Completed (its content has been produced and handed off, so the
 * topic no longer has enough runway to change).
 */
export async function updateCalendarEntryTitle(projectId: string, taskId: string, formData: FormData) {
  return runAction(async () => {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in.");

  const socialMediaGroup = await prisma.taskGroup.findFirst({
    where: { projectId, pod: { name: SOCIAL_MEDIA_POD_NAME } },
  });
  if (!canViewContentCalendar(user, socialMediaGroup)) {
    throw new Error("You don't have access to this Content Calendar.");
  }

  const loaded = await loadEntryTasks(taskId);
  const task = loaded?.task;
  if (!loaded || !task || task.projectId !== projectId || !task.contentTypeId || !task.publishDate) {
    throw new Error("Calendar entry not found.");
  }
  // Editable while in production; locked once any of the post's tasks is Completed (produced and handed off). A
  // "Content + Design" pair is renamed together, so both halves keep the same topic.
  if (loaded.entryTasks.some((t) => t.status === "COMPLETED")) {
    throw new Error("This post has been produced (or part of it has) — its topic can no longer be changed.");
  }

  const parsed = updateTitleSchema.safeParse({ title: formData.get("title") });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");
  }

  const ids = loaded.entryTasks.map((t) => t.id);
  await prisma.task.updateMany({ where: { id: { in: ids } }, data: { name: parsed.data.title } });

  revalidatePath(`/content-calendar/${projectId}`);
  revalidatePath(`/projects/${projectId}`);
  for (const id of ids) revalidatePath(`/projects/${projectId}/tasks/${id}`);
  });
}

/**
 * Marks a calendar post as Arabic (written by an outside team) and tracks the request to them; null = not Arabic. Set on
 * the task page by anyone who can view the calendar: the project's Social Media Lead, the overseeing Cluster Head, and
 * Managers and Super Admins. Unlike the date and topic it never locks, because it records what happened outside the console. Every task of the post is updated: both halves of a
 * "Content + Design" pair, and the whole hand-off chain, whichever of its tasks it was changed from.
 */
export async function setArabicContentStatus(projectId: string, taskId: string, status: ArabicStatus | null) {
  return runAction(async () => {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not signed in.");

    const socialMediaGroup = await prisma.taskGroup.findFirst({
      where: { projectId, pod: { name: SOCIAL_MEDIA_POD_NAME } },
    });
    if (!canViewContentCalendar(user, socialMediaGroup)) {
      throw new Error("Only this project's Social Media Lead or Cluster Head (or Admin) can change the Arabic content status.");
    }
    if (status !== null && !ARABIC_STATUSES.includes(status)) throw new Error("Choose a valid Arabic content status.");

    const loaded = await loadEntryTasks(taskId);
    if (!loaded || loaded.task.projectId !== projectId || !loaded.task.publishDate) {
      throw new Error("Calendar entry not found.");
    }

    const ids = loaded.entryTasks.map((t) => t.id);
    // Follow the hand-offs both ways (a chain: each task has at most one predecessor and one successor).
    let previous = loaded.task.predecessorTaskId;
    while (previous && !ids.includes(previous)) {
      ids.push(previous);
      previous = (await prisma.task.findUnique({ where: { id: previous }, select: { predecessorTaskId: true } }))?.predecessorTaskId ?? null;
    }
    let next = await prisma.task.findUnique({ where: { predecessorTaskId: taskId }, select: { id: true } });
    while (next && !ids.includes(next.id)) {
      ids.push(next.id);
      next = await prisma.task.findUnique({ where: { predecessorTaskId: next.id }, select: { id: true } });
    }
    await prisma.task.updateMany({ where: { id: { in: ids } }, data: { arabicContentStatus: status } });

    revalidatePath(`/content-calendar/${projectId}`);
    for (const id of ids) revalidatePath(`/projects/${projectId}/tasks/${id}`);
  });
}
