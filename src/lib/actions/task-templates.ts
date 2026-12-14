"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { canManageTemplatesForPod } from "@/lib/permissions";
import { runAction } from "@/lib/run-action";
import { FREQUENCY_VALUES, PRIORITY_VALUES, TEMPLATE_LIMITS } from "@/lib/task-templates";
import type { Prisma } from "@/generated/prisma/client";

// Settings → Task Templates: each team (pod) maintains its own templates. Every action re-checks that
// the signed-in user may manage THAT team's templates (canManageTemplatesForPod) — Admin for every
// team, otherwise "Manage Task Templates" for the team(s) their role covers.

const PAGE = "/admin/task-templates";

async function requireTeam(podId: string) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Your session has expired. Please sign in again.");
  const pod = await prisma.pod.findUnique({ where: { id: podId }, select: { id: true, clusterId: true } });
  if (!pod) throw new Error("This team no longer exists.");
  if (!canManageTemplatesForPod(user, pod)) throw new Error("You can't manage this team's task templates.");
  return pod;
}

async function requireTemplate(id: string) {
  const template = await prisma.taskTemplate.findUnique({
    where: { id },
    select: { id: true, podId: true, category: true, name: true },
  });
  if (!template) throw new Error("This template no longer exists. Reload the page.");
  await requireTeam(template.podId);
  return template;
}

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");

const categorySchema = z
  .string()
  .trim()
  .min(1, "Choose or type a category.")
  .max(TEMPLATE_LIMITS.category, `A category can be at most ${TEMPLATE_LIMITS.category} characters.`);

// Everything but the task name, shared by "Add template", "Add several" and "Edit".
const sharedSchema = z.object({
  category: categorySchema,
  frequency: z.enum(FREQUENCY_VALUES, { message: "Choose how often this task comes round." }),
  priority: z.enum(PRIORITY_VALUES, { message: "Choose a priority." }),
  defaultOwnerLabel: z
    .string()
    .trim()
    .max(TEMPLATE_LIMITS.owner, `Suggested owner can be at most ${TEMPLATE_LIMITS.owner} characters.`)
    .transform((v) => v || null),
  assignToLead: z.boolean(),
});

const nameSchema = z
  .string()
  .trim()
  .min(1, "Give the task a name.")
  .max(TEMPLATE_LIMITS.name, `A task name can be at most ${TEMPLATE_LIMITS.name} characters.`);

// Browsers submit a textarea's line breaks as \r\n; store plain \n so tasks get the same text everywhere.
const instructionsSchema = z
  .string()
  .transform((v) => v.replace(/\r\n?/g, "\n"))
  .pipe(
    z
      .string()
      .trim()
      .max(TEMPLATE_LIMITS.instructions, `Instructions can be at most ${TEMPLATE_LIMITS.instructions} characters.`),
  )
  .transform((v) => v || null);

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new Error(r.error.issues[0]?.message ?? "Please check the form.");
  return r.data;
}

function readShared(formData: FormData) {
  return parse(sharedSchema, {
    category: str(formData.get("category")),
    frequency: str(formData.get("frequency")),
    priority: str(formData.get("priority")) || "MEDIUM",
    defaultOwnerLabel: str(formData.get("defaultOwnerLabel")),
    assignToLead: formData.get("assignToLead") === "on",
  });
}

/** Next free position at the end of a category. */
async function nextSortOrder(db: Prisma.TransactionClient, podId: string, category: string) {
  const { _max } = await db.taskTemplate.aggregate({ where: { podId, category }, _max: { sortOrder: true } });
  return (_max.sortOrder ?? -1) + 1;
}

/** Names already in a category, lower-cased — a category never holds the same task twice. */
async function namesIn(db: Prisma.TransactionClient, podId: string, category: string, exceptId?: string) {
  const rows = await db.taskTemplate.findMany({
    where: { podId, category, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { name: true },
  });
  return new Set(rows.map((r) => r.name.toLowerCase()));
}

/** Serialise writes to one team's templates, so positions and duplicate checks never race. */
async function lockTeam(tx: Prisma.TransactionClient, podId: string) {
  await tx.$queryRaw`SELECT "id" FROM "pods" WHERE "id" = ${podId} FOR UPDATE`;
}

export async function createTaskTemplate(podId: string, formData: FormData) {
  return runAction(async () => {
    await requireTeam(podId);
    const shared = readShared(formData);
    const name = parse(nameSchema, str(formData.get("name")));
    const instructions = parse(instructionsSchema, str(formData.get("instructions")));

    await prisma.$transaction(async (tx) => {
      await lockTeam(tx, podId);
      if ((await namesIn(tx, podId, shared.category)).has(name.toLowerCase())) {
        throw new Error(`"${name}" is already in ${shared.category}.`);
      }
      await tx.taskTemplate.create({
        data: { podId, name, instructions, ...shared, sortOrder: await nextSortOrder(tx, podId, shared.category) },
      });
    });
    revalidatePath(PAGE);
    return { ok: true as const };
  });
}

/** "Add several": one task per line, all sharing the same category, frequency, priority and owner. */
export async function createTaskTemplatesBulk(podId: string, formData: FormData) {
  return runAction(async () => {
    await requireTeam(podId);
    const shared = readShared(formData);

    const seen = new Set<string>();
    const names: string[] = [];
    for (const line of str(formData.get("names")).split(/\r?\n/)) {
      const name = line.trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      if (name.length > TEMPLATE_LIMITS.name) {
        throw new Error(`"${name.slice(0, 40)}…" is longer than ${TEMPLATE_LIMITS.name} characters.`);
      }
      seen.add(name.toLowerCase());
      names.push(name);
    }
    if (names.length === 0) throw new Error("Type at least one task, one per line.");
    if (names.length > TEMPLATE_LIMITS.bulk) throw new Error(`Add at most ${TEMPLATE_LIMITS.bulk} tasks at a time.`);

    const { added, skipped } = await prisma.$transaction(async (tx) => {
      await lockTeam(tx, podId);
      const existing = await namesIn(tx, podId, shared.category);
      const fresh = names.filter((n) => !existing.has(n.toLowerCase()));
      const start = await nextSortOrder(tx, podId, shared.category);
      if (fresh.length > 0) {
        await tx.taskTemplate.createMany({
          data: fresh.map((name, i) => ({ podId, name, ...shared, sortOrder: start + i })),
        });
      }
      return { added: fresh.length, skipped: names.length - fresh.length };
    });
    if (added === 0) throw new Error(`All of these are already in ${shared.category}.`);

    revalidatePath(PAGE);
    return {
      ok: true as const,
      notice: `Added ${added} template${added === 1 ? "" : "s"} to ${shared.category}.${
        skipped > 0 ? ` ${skipped} skipped — already there.` : ""
      }`,
    };
  });
}

export async function updateTaskTemplate(id: string, formData: FormData) {
  return runAction(async () => {
    const template = await requireTemplate(id);
    const shared = readShared(formData);
    const name = parse(nameSchema, str(formData.get("name")));
    const instructions = parse(instructionsSchema, str(formData.get("instructions")));

    await prisma.$transaction(async (tx) => {
      await lockTeam(tx, template.podId);
      if ((await namesIn(tx, template.podId, shared.category, id)).has(name.toLowerCase())) {
        throw new Error(`"${name}" is already in ${shared.category}.`);
      }
      const moved = shared.category !== template.category;
      await tx.taskTemplate.update({
        where: { id },
        data: {
          name,
          instructions,
          ...shared,
          // Moved to another category: it joins the end of that one.
          ...(moved ? { sortOrder: await nextSortOrder(tx, template.podId, shared.category) } : {}),
        },
      });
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

/** Move a template one place up or down within its category. */
export async function moveTaskTemplate(id: string, direction: "up" | "down") {
  return runAction(async () => {
    const template = await requireTemplate(id);
    await prisma.$transaction(async (tx) => {
      await lockTeam(tx, template.podId);
      // Re-read inside the lock: the category may have changed since the page loaded.
      const current = await tx.taskTemplate.findUnique({ where: { id }, select: { category: true } });
      if (!current) throw new Error("This template no longer exists. Reload the page.");
      const rows = await tx.taskTemplate.findMany({
        where: { podId: template.podId, category: current.category },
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

/** Rename a category for every template in it. Renaming onto an existing category merges the two. */
export async function renameTaskTemplateCategory(podId: string, formData: FormData) {
  return runAction(async () => {
    await requireTeam(podId);
    const from = str(formData.get("from"));
    const to = parse(categorySchema, str(formData.get("to")));
    if (to === from) throw new Error("There's nothing to change.");

    const merged = await prisma.$transaction(async (tx) => {
      await lockTeam(tx, podId);
      const moving = await tx.taskTemplate.findMany({
        where: { podId, category: from },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
        select: { id: true, name: true },
      });
      if (moving.length === 0) throw new Error("This category no longer exists. Reload the page.");
      const target = await namesIn(tx, podId, to);
      const clash = moving.find((m) => target.has(m.name.toLowerCase()));
      if (clash) throw new Error(`"${clash.name}" is already in ${to}. Rename or delete one of them first.`);
      const start = await nextSortOrder(tx, podId, to);
      await Promise.all(
        moving.map((m, n) =>
          tx.taskTemplate.update({ where: { id: m.id }, data: { category: to, sortOrder: start + n } }),
        ),
      );
      return target.size > 0;
    });
    revalidatePath(PAGE);
    return { ok: true as const, notice: merged ? `Moved into ${to}.` : `Renamed to ${to}.` };
  });
}
