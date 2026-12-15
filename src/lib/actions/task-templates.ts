"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { canManageTemplatesForPod } from "@/lib/permissions";
import { runAction } from "@/lib/run-action";
import { cleanItemNames, TEMPLATE_LIMITS } from "@/lib/task-templates";
import type { Prisma } from "@/generated/prisma/client";

// Settings → Sprint Templates: each team (pod) maintains its own templates — a name (the main task's, shown as the
// "sprint name") and its sub-tasks. Every action re-checks that the signed-in user may manage THAT team's templates
// (canManageTemplatesForPod) — Admin for every team, otherwise "Manage Sprint Templates" for the team(s) their role
// covers.

const PAGE = "/admin/task-templates";

async function requireTeam(podId: string) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Your session has expired. Please sign in again.");
  const pod = await prisma.pod.findUnique({ where: { id: podId }, select: { id: true, clusterId: true } });
  if (!pod) throw new Error("This team no longer exists.");
  if (!canManageTemplatesForPod(user, pod)) throw new Error("You can't manage this team's sprint templates.");
  return pod;
}

async function requireTemplate(id: string) {
  const template = await prisma.taskTemplate.findUnique({ where: { id }, select: { id: true, podId: true, name: true } });
  if (!template) throw new Error("This template no longer exists. Reload the page.");
  await requireTeam(template.podId);
  return template;
}

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");

const templateSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give the sprint a name.")
    .max(TEMPLATE_LIMITS.name, `A sprint name can be at most ${TEMPLATE_LIMITS.name} characters.`),
  items: z
    .array(z.string().max(TEMPLATE_LIMITS.item, `A sub-task can be at most ${TEMPLATE_LIMITS.item} characters.`))
    .min(1, "Add at least one sub-task.")
    .max(TEMPLATE_LIMITS.items, `A template can hold at most ${TEMPLATE_LIMITS.items} sub-tasks.`),
});

/** The form: the sprint name and one `item` field per sub-task (blank rows and repeats dropped). */
function readTemplate(formData: FormData) {
  const r = templateSchema.safeParse({
    name: str(formData.get("name")),
    items: cleanItemNames(formData.getAll("item").map(str)),
  });
  if (!r.success) throw new Error(r.error.issues[0]?.message ?? "Please check the form.");
  return r.data;
}

/** Serialise writes to one team's templates, so positions and duplicate checks never race. */
async function lockTeam(tx: Prisma.TransactionClient, podId: string) {
  await tx.$queryRaw`SELECT "id" FROM "pods" WHERE "id" = ${podId} FOR UPDATE`;
}

/** A team never holds two templates with the same name (ignoring case). */
async function assertNameFree(tx: Prisma.TransactionClient, podId: string, name: string, exceptId?: string) {
  const clash = await tx.taskTemplate.findFirst({
    where: { podId, name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { name: true },
  });
  if (clash) throw new Error(`This team already has a template called "${clash.name}".`);
}

const itemRows = (items: string[]) => items.map((name, sortOrder) => ({ name, sortOrder }));

export async function createTaskTemplate(podId: string, formData: FormData) {
  return runAction(async () => {
    await requireTeam(podId);
    const { items, ...data } = readTemplate(formData);

    await prisma.$transaction(async (tx) => {
      await lockTeam(tx, podId);
      await assertNameFree(tx, podId, data.name);
      const { _max } = await tx.taskTemplate.aggregate({ where: { podId }, _max: { sortOrder: true } });
      await tx.taskTemplate.create({
        data: {
          podId,
          ...data,
          sortOrder: (_max.sortOrder ?? -1) + 1,
          items: { create: itemRows(items) },
        },
      });
    });
    revalidatePath(PAGE);
    return { ok: true as const };
  });
}

/** Saves the name and the sub-task list as it now stands (in that order). Tasks already created from the template
 * are untouched. */
export async function updateTaskTemplate(id: string, formData: FormData) {
  return runAction(async () => {
    const template = await requireTemplate(id);
    const { items, ...data } = readTemplate(formData);

    await prisma.$transaction(async (tx) => {
      await lockTeam(tx, template.podId);
      await assertNameFree(tx, template.podId, data.name, id);
      await tx.taskTemplateItem.deleteMany({ where: { templateId: id } });
      await tx.taskTemplate.update({ where: { id }, data: { ...data, items: { create: itemRows(items) } } });
    });
    revalidatePath(PAGE);
    return { ok: true as const };
  });
}

/** Hide a template from "+ Add from templates" (or show it again) without deleting it. */
export async function setTaskTemplateActive(id: string, active: boolean) {
  return runAction(async () => {
    await requireTemplate(id);
    await prisma.taskTemplate.update({ where: { id }, data: { active } });
    revalidatePath(PAGE);
    return { ok: true as const };
  });
}

/** Tasks already created from it are untouched; they just stop pointing back at it. */
export async function deleteTaskTemplate(id: string) {
  return runAction(async () => {
    await requireTemplate(id);
    await prisma.taskTemplate.delete({ where: { id } });
    revalidatePath(PAGE);
    return { ok: true as const };
  });
}

/** Move a template one place up or down in its team's list. */
export async function moveTaskTemplate(id: string, direction: "up" | "down") {
  return runAction(async () => {
    const template = await requireTemplate(id);
    await prisma.$transaction(async (tx) => {
      await lockTeam(tx, template.podId);
      const rows = await tx.taskTemplate.findMany({
        where: { podId: template.podId },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
        select: { id: true, sortOrder: true },
      });
      const i = rows.findIndex((r) => r.id === id);
      const j = direction === "up" ? i - 1 : i + 1;
      if (i < 0 || j < 0 || j >= rows.length) return; // already at that end
      [rows[i], rows[j]] = [rows[j], rows[i]];
      // Renumber 0..n so ties left by older data can never block a move.
      await Promise.all(
        rows.map((r, n) => (r.sortOrder === n ? null : tx.taskTemplate.update({ where: { id: r.id }, data: { sortOrder: n } }))),
      );
    });
    revalidatePath(PAGE);
    return { ok: true as const };
  });
}
