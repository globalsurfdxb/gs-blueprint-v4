// Seeds the SEO team's Task Templates (data/seo-task-catalog.json) into the "SEO" team (pod).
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
import type { TaskTemplateFrequency, TaskPriority } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

type Item = {
  category: string;
  name: string;
  frequency: TaskTemplateFrequency;
  defaultOwnerLabel: string | null;
  priority: TaskPriority;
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

  const removed = await prisma.taskTemplate.deleteMany({ where: { podId: pod.id } });
  await prisma.taskTemplate.createMany({
    data: items.map((i) => ({
      podId: pod.id,
      category: i.category,
      name: i.name,
      frequency: i.frequency,
      defaultOwnerLabel: i.defaultOwnerLabel,
      // The sheet's "SEO Team Lead" owner meant "give it to the group's Lead".
      assignToLead: i.defaultOwnerLabel === "SEO Team Lead",
      priority: i.priority,
      sortOrder: i.sortOrder,
    })),
  });
  const count = await prisma.taskTemplate.count({ where: { podId: pod.id } });

  console.log(`SEO catalog seeded into pod "${pod.name}" (${pod.cluster.name}): removed ${removed.count}, now ${count} templates.`);
}

main()
  .catch((e) => {
    console.error("FAILED:", e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
