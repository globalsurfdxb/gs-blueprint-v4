// One-time data migration: move existing QA testers (User.isQa = true) onto an Access Role so QA is
// managed the same way as every other grant. Idempotent — safe to run more than once.
//
//   LOCAL: DATABASE_URL="postgresql://gs:gs_local@localhost:5433/gs_blueprint" npx tsx prisma/migrate-qa-to-access-role.ts
//   PROD : npx tsx prisma/migrate-qa-to-access-role.ts        (no inline override — uses .env.local)
//
// What it does:
//   1. Ensures an Access Role "QA Testers" exists, carrying the QA_CLOSE_BUGS permission.
//   2. Assigns every current isQa=true user to it.
//   3. Sets isQa=false for those users, so the legacy flag is retired and the role is the single
//      source of truth (QA can then be removed by unassigning the role).
// Run it AFTER deploying the code that honours the permission, so no tester loses access mid-way.
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

const QA_PERMISSION = "QA_CLOSE_BUGS"; // must match PERMISSION.QA_CLOSE_BUGS in src/lib/access/catalog.ts
const ROLE_NAME = "QA Testers";

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  console.log(`Target DB host: ${/@([^/]+)/.exec(url)?.[1] ?? "(unknown)"}`);

  // 1. Ensure the role + its permission exist (idempotent).
  const role = await prisma.accessRole.upsert({
    where: { name: ROLE_NAME },
    create: { name: ROLE_NAME, description: "Close or reopen bugs after retest (migrated from the per-user QA flag)." },
    update: {},
    select: { id: true },
  });
  await prisma.accessRolePermission.upsert({
    where: { accessRoleId_permission: { accessRoleId: role.id, permission: QA_PERMISSION } },
    create: { accessRoleId: role.id, permission: QA_PERMISSION },
    update: {},
  });

  // 2. Assign every current QA tester to the role.
  const testers = await prisma.user.findMany({ where: { isQa: true }, select: { id: true, name: true } });
  console.log(`Found ${testers.length} user(s) with isQa = true.`);
  for (const t of testers) {
    await prisma.userAccessRole.upsert({
      where: { userId_accessRoleId: { userId: t.id, accessRoleId: role.id } },
      create: { userId: t.id, accessRoleId: role.id },
      update: {},
    });
    console.log(`  assigned "QA Testers" -> ${t.name}`);
  }

  // 3. Retire the legacy flag for those users (now covered by the role).
  const cleared = await prisma.user.updateMany({ where: { isQa: true }, data: { isQa: false } });
  console.log(`Cleared isQa flag on ${cleared.count} user(s). QA is now managed via the "${ROLE_NAME}" Access Role.`);

  const assigned = await prisma.userAccessRole.count({ where: { accessRoleId: role.id } });
  console.log(`Done. "${ROLE_NAME}" now has ${assigned} member(s).`);
}

main().catch((e) => { console.error("FAILED:", e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
