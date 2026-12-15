// Seeds the SEO team's Task Templates (data/seo-task-catalog.json) into the "SEO" team (pod). The file lists single
// tasks by category; each category becomes one template (its "sprint name") with those tasks as its sub-tasks.
//
// Teams now maintain their templates themselves in Settings → Task Templates, so this is only for a
// first load. If the SEO team already has templates it stops, because reseeding REPLACES them and
// would throw away every edit made on that page. Pass --replace to do that deliberately. Tasks
// already created from old entries keep working — their source_template_id just goes null
// (onDelete: SetNull). Run with DATABASE_URL pointed at the target database:
//   LOCAL: DATABASE_URL="postgresql://gs:gs_local@localhost:5433/gs_blueprint" npx tsx prisma/seed-seo-templates.ts
import { readFileSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

type Item = {
  category: string;
  name: string;
  sortOrder: number;
};

async function main() {
  const file = path.resolve("data/seo-task-catalog.json");
  const { items } = JSON.parse(readFileSync(file, "utf8")) as { items: Item[] };

  const seoPods = await prisma.pod.findMany({
    where: { name: "SEO" },
    include: { cluster: { select: { name: true } } },
  });
  if (seoPods.length === 0) throw new Error('No pod named "SEO" found — create the SEO discipline first.');
  if (seoPods.length > 1) {
    throw new Error(
      `Found ${seoPods.length} pods named "SEO" (${seoPods.map((p) => p.cluster.name).join(", ")}) — disambiguate before seeding.`,
    );
  }
  const pod = seoPods[0];

  const existing = await prisma.taskTemplate.count({ where: { podId: pod.id } });
  if (existing > 0 && !process.argv.includes("--replace")) {
    throw new Error(
      `The SEO team already has ${existing} templates. Reseeding would replace them and lose any edits made in ` +
        "Settings → Task Templates. Re-run with --replace only if that is really what you want.",
    );
  }

  // One template per category, in category order; its tasks become sub-tasks in the file's order. The file's
  // frequency and owner columns are no longer used.
  const byCategory = new Map<string, Item[]>();
  for (const i of [...items].sort((a, b) => a.sortOrder - b.sortOrder)) {
    byCategory.set(i.category, [...(byCategory.get(i.category) ?? []), i]);
  }
  const categories = [...byCategory.keys()].sort((a, b) => a.localeCompare(b));

  const removed = await prisma.$transaction(async (tx) => {
    const { count } = await tx.taskTemplate.deleteMany({ where: { podId: pod.id } });
    for (const [n, category] of categories.entries()) {
      const tasks = byCategory.get(category)!;
      await tx.taskTemplate.create({
        data: {
          podId: pod.id,
          name: category,
          sortOrder: n,
          items: { create: tasks.map((t, i) => ({ name: t.name, sortOrder: i })) },
        },
      });
    }
    return count;
  });
  const [count, subtasks] = await Promise.all([
    prisma.taskTemplate.count({ where: { podId: pod.id } }),
    prisma.taskTemplateItem.count({ where: { template: { podId: pod.id } } }),
  ]);

  console.log(
    `SEO catalog seeded into pod "${pod.name}" (${pod.cluster.name}): removed ${removed}, now ${count} templates with ${subtasks} sub-tasks.`,
  );
}

main()
  .catch((e) => {
    console.error("FAILED:", e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
