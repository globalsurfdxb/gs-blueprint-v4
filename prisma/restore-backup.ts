// Restore a GS Blueprint backup (Admin → Backups) into an EMPTY, freshly migrated PostgreSQL database.
// For disaster recovery when the provider's point-in-time restore can't be used. Run by hand; never from the app.
//
// 1. Create an empty database and build its tables (same DATABASE_URL as step 2):
//      $env:DATABASE_URL = "<target database URL>"
//      npx prisma migrate deploy
// 2. Rehearse, then restore (PowerShell):
//      $env:BACKUP_ENCRYPTION_KEY = "<key>"      # only for an encrypted (.enc) file
//      npx tsx prisma/restore-backup.ts <backup file> --target=<host>/<database> --dry-run
//      npx tsx prisma/restore-backup.ts <backup file> --target=<host>/<database>
//      Remove-Item Env:DATABASE_URL, Env:BACKUP_ENCRYPTION_KEY
//
// Options:
//   --target=<host>/<database>  Required. Must match DATABASE_URL exactly, so the database is named twice.
//   --dry-run                   Do the whole restore and check it, then roll it back. Nothing is kept.
//   --fix-orphans               Older (version 1) backups were not read from one snapshot, so a row written while
//                               the backup ran can point at a row the file doesn't contain. Without this flag the
//                               restore stops and lists them; with it, such links are cleared (optional ones) or
//                               the rows are left out (required ones), and each is reported.
//
// Safety:
//   - DATABASE_URL comes from the environment only, never from .env files.
//   - Refuses a database that already holds users, clients, projects or tasks: it never overwrites live data.
//   - Checks the file's checksum and row counts before connecting.
//   - One transaction: any error rolls back everything.
import { readFileSync } from "node:fs";
import crypto from "node:crypto";
import { Client } from "pg";
import { decryptBackup } from "../src/lib/backup-crypto";

const SUPPORTED_VERSIONS = [1, 2, 3];
/** A database with rows in any of these is live, not freshly migrated. */
const LIVE_DATA_TABLES = ["users", "clients", "projects", "tasks"];

/**
 * Backups made before task templates had sub-tasks (no taskTemplateItems) hold one row per task, grouped by
 * category. Steps 2-4 of migration 20261218140000_task_template_subtasks, run after those rows are restored: each
 * category becomes one template whose sub-tasks are its tasks. Keep the two in step.
 */
const CONVERT_FLAT_TASK_TEMPLATES = `
INSERT INTO "task_templates" (
    "id", "pod_id", "name", "frequency", "default_owner_label", "sort_order", "active",
    "created_at", "updated_at", "category", "assign_to_lead", "priority"
)
SELECT
    'tpl' || md5("pod_id" || ':' || "category"), "pod_id", "category",
    mode() WITHIN GROUP (ORDER BY "frequency"), mode() WITHIN GROUP (ORDER BY "default_owner_label"),
    (row_number() OVER (PARTITION BY "pod_id" ORDER BY "category") - 1)::int,
    bool_or("active"), min("created_at"), CURRENT_TIMESTAMP, "category", true, 'MEDIUM'
FROM "task_templates"
GROUP BY "pod_id", "category";

INSERT INTO "task_template_items" ("id", "template_id", "name", "sort_order")
SELECT 'tti' || md5(o."id"), n."id", o."name",
    (row_number() OVER (PARTITION BY n."id" ORDER BY o."sort_order", o."name", o."id") - 1)::int
FROM "task_templates" o
JOIN "task_templates" n ON n."id" = 'tpl' || md5(o."pod_id" || ':' || o."category")
WHERE o."id" <> n."id" AND (o."active" OR NOT n."active");

UPDATE "tasks" SET "source_template_id" = NULL
WHERE "source_template_id" IN (
    SELECT "id" FROM "task_templates" WHERE "id" <> 'tpl' || md5("pod_id" || ':' || "category")
);

DELETE FROM "task_templates" WHERE "id" <> 'tpl' || md5("pod_id" || ':' || "category");
`;

type Row = Record<string, unknown>;
type Fk = { table: string; refTable: string; columns: string[]; refColumns: string[] };
type ColumnInfo = { nullable: boolean };

function fail(message: string): never {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;

// ---------- arguments ----------
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")).map((a) => a.split("=")[0]));
for (const f of flags) {
  if (!["--target", "--dry-run", "--fix-orphans"].includes(f)) fail(`Unknown option ${f}.`);
}
const file = args.find((a) => !a.startsWith("--"));
const target = args.find((a) => a.startsWith("--target="))?.slice("--target=".length);
const dryRun = flags.has("--dry-run");
const fixOrphans = flags.has("--fix-orphans");
if (!file) fail("Give the backup file: npx tsx prisma/restore-backup.ts <file> --target=<host>/<database>");

// ---------- target database: named twice ----------
const url = process.env.DATABASE_URL;
if (!url) fail("Set DATABASE_URL to the target database first. It is never read from a .env file.");
let host: string;
let database: string;
try {
  const parsed = new URL(url);
  host = parsed.hostname;
  database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
} catch {
  fail("DATABASE_URL is not a valid connection URL.");
}
if (!target) fail(`DATABASE_URL points at ${host}/${database}. Pass --target=${host}/${database} to confirm that is the database to restore into.`);
if (target !== `${host}/${database}`) fail(`--target=${target} doesn't match DATABASE_URL, which points at ${host}/${database}. Nothing was done.`);

// ---------- read, decrypt and check the file (before connecting) ----------
let raw: Buffer;
try {
  raw = readFileSync(file);
} catch {
  fail(`Can't read ${file}.`);
}
type BackupFile = {
  meta: { app?: string; schemaVersion?: number; generatedAt?: string; rowCounts?: Record<string, number>; checksum?: string };
  data: Record<string, Row[]>;
};
function parseJson(buf: Buffer): BackupFile | null {
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch {
    return null;
  }
}
// A plain backup is JSON; anything else is treated as encrypted. (Not decided by the first byte: an encrypted file
// starts with a random IV, which can happen to look like "{".)
let backup = parseJson(raw);
const plain = backup !== null;
if (!backup) {
  const key = process.env.BACKUP_ENCRYPTION_KEY;
  if (!key) fail("This backup isn't plain JSON, so it's encrypted (or not a backup). Set BACKUP_ENCRYPTION_KEY to the key it was made with.");
  let decrypted: Buffer;
  try {
    decrypted = decryptBackup(raw, key);
  } catch {
    fail("Couldn't decrypt the backup: the key is wrong, or the file is damaged.");
  }
  backup = parseJson(decrypted);
  if (!backup) fail("The decrypted file isn't a readable backup (invalid JSON).");
}
const { meta, data } = backup;
if (meta?.app !== "gs-blueprint" || !data || typeof data !== "object") fail("This isn't a GS Blueprint backup file.");
if (!SUPPORTED_VERSIONS.includes(meta.schemaVersion ?? -1)) {
  fail(`Backup format version ${meta.schemaVersion} isn't supported by this script (supports ${SUPPORTED_VERSIONS.join(", ")}).`);
}
const checksum = crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");
if (checksum !== meta.checksum) fail("The backup's checksum doesn't match its contents: the file is damaged or was edited.");
for (const [key, rows] of Object.entries(data)) {
  if (!Array.isArray(rows)) fail(`Table ${key} in the backup isn't a list of rows.`);
  if (meta.rowCounts?.[key] !== rows.length) fail(`Table ${key} has ${rows.length} rows but the backup says ${meta.rowCounts?.[key]}.`);
}
const totalRows = Object.values(data).reduce((n, rows) => n + rows.length, 0);

console.log(`Backup:   ${file}`);
console.log(`          made ${meta.generatedAt}, format v${meta.schemaVersion}, ${Object.keys(data).length} tables, ${totalRows} rows, checksum OK${plain ? "" : ", decrypted"}`);
console.log(`Target:   ${host}/${database}`);
console.log(`Mode:     ${dryRun ? "DRY RUN — everything is rolled back at the end" : "RESTORE"}${fixOrphans ? " (fixing orphans)" : ""}\n`);

async function main() {
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await restore(db);
  } finally {
    await db.end();
  }
}

async function restore(db: Client) {
  // ---------- the target's own structure ----------
  const tableRes = await db.query<{ table_name: string }>(
    `select table_name from information_schema.tables
     where table_schema = 'public' and table_type = 'BASE TABLE' and table_name <> '_prisma_migrations'`,
  );
  const dbTables = new Set(tableRes.rows.map((r) => r.table_name));
  if (dbTables.size === 0) fail("The target database has no tables. Run `npx prisma migrate deploy` against it first.");

  const colRes = await db.query<{ table_name: string; column_name: string; is_nullable: string }>(
    `select table_name, column_name, is_nullable from information_schema.columns where table_schema = 'public'`,
  );
  const columns = new Map<string, Map<string, ColumnInfo>>();
  for (const c of colRes.rows) {
    if (!columns.has(c.table_name)) columns.set(c.table_name, new Map());
    columns.get(c.table_name)!.set(c.column_name, { nullable: c.is_nullable === "YES" });
  }

  const fkRes = await db.query<{ table_name: string; ref_table: string; columns: string[]; ref_columns: string[] }>(
    `select t.relname as table_name, rt.relname as ref_table,
            (select array_agg(a.attname::text order by k.ord) from unnest(c.conkey) with ordinality k(attnum, ord)
               join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) as columns,
            (select array_agg(a.attname::text order by k.ord) from unnest(c.confkey) with ordinality k(attnum, ord)
               join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum) as ref_columns
     from pg_constraint c
     join pg_class t on t.oid = c.conrelid
     join pg_class rt on rt.oid = c.confrelid
     join pg_namespace n on n.oid = t.relnamespace
     where c.contype = 'f' and n.nspname = 'public'`,
  );
  const fks: Fk[] = fkRes.rows.map((r) => ({ table: r.table_name, refTable: r.ref_table, columns: r.columns, refColumns: r.ref_columns }));

  // ---------- never overwrite live data ----------
  for (const t of LIVE_DATA_TABLES) {
    if (!dbTables.has(t)) continue;
    const { rows } = await db.query(`select 1 from ${q(t)} limit 1`);
    if (rows.length > 0) {
      fail(`The target database already has rows in "${t}". The restore only runs into an empty, freshly migrated database, so it can never overwrite live data.`);
    }
  }

  // ---------- backup tables → database tables, fields → columns ----------
  const tables = new Map<string, { rows: Row[] }>();
  for (const [key, rows] of Object.entries(data)) {
    const table = snake(key);
    if (!dbTables.has(table)) {
      fail(`The backup has a table "${table}" that this database doesn't. Run \`npx prisma migrate deploy\` with the app version the backup came from (or newer).`);
    }
    const cols = columns.get(table)!;
    const fieldToColumn = new Map<string, string>();
    const unknown = new Set<string>();
    for (const row of rows) {
      for (const field of Object.keys(row)) {
        if (fieldToColumn.has(field) || unknown.has(field)) continue;
        const col = cols.has(field) ? field : cols.has(snake(field)) ? snake(field) : null;
        if (col) fieldToColumn.set(field, col);
        else unknown.add(field);
      }
    }
    if (unknown.size > 0) {
      fail(`"${table}" in the backup has fields this database doesn't: ${[...unknown].join(", ")}. Run \`npx prisma migrate deploy\` with a newer app version.`);
    }
    // Rows keyed by column name from here on.
    const byColumn = rows.map((row) => Object.fromEntries(Object.entries(row).map(([f, v]) => [fieldToColumn.get(f)!, v])));
    tables.set(table, { rows: byColumn });
  }

  // ---------- insert order: parents before children (self-references are fine within one statement) ----------
  const order: string[] = [];
  const pending = new Set(tables.keys());
  while (pending.size > 0) {
    const ready = [...pending].filter((t) =>
      fks.every((fk) => fk.table !== t || fk.refTable === t || !pending.has(fk.refTable)),
    );
    if (ready.length === 0) fail(`Can't order these tables for insert (circular references): ${[...pending].join(", ")}.`);
    for (const t of ready) {
      order.push(t);
      pending.delete(t);
    }
  }

  // ---------- links the file can't satisfy ----------
  // A table in the backup is replaced wholesale, so its valid keys are the backup's rows. A table NOT in the backup
  // (e.g. task_templates in a version 1 file) keeps what the target already has, so its valid keys are the target's.
  const targetKeys = new Map<string, Set<string>>();
  async function validKeys(refTable: string, refColumn: string): Promise<Set<string>> {
    const inBackup = tables.get(refTable);
    if (inBackup) return new Set(inBackup.rows.map((r) => r[refColumn]).filter((v) => v != null).map(String));
    const cacheKey = `${refTable}.${refColumn}`;
    if (!targetKeys.has(cacheKey)) {
      const { rows } = await db.query<{ v: string }>(`select ${q(refColumn)}::text as v from ${q(refTable)}`);
      targetKeys.set(cacheKey, new Set(rows.map((r) => r.v)));
    }
    return targetKeys.get(cacheKey)!;
  }

  const notes: string[] = [];
  const orphanReport: string[] = [];
  for (let pass = 0, changed = true; changed; pass++) {
    changed = false;
    if (pass > 50) fail("Orphan clean-up didn't settle. The backup is too inconsistent to restore automatically.");
    for (const fk of fks) {
      const t = tables.get(fk.table);
      if (!t || t.rows.length === 0) continue;
      if (fk.columns.length !== 1) {
        const hasValues = t.rows.some((r) => fk.columns.some((c) => r[c] != null));
        if (hasValues && !tables.has(fk.refTable)) fail(`"${fk.table}" links to "${fk.refTable}" by several columns, and that table isn't in the backup.`);
        continue; // multi-column links between backed-up tables are left to the database to check
      }
      const [col] = fk.columns;
      const valid = await validKeys(fk.refTable, fk.refColumns[0]);
      const bad = t.rows.filter((r) => r[col] != null && !valid.has(String(r[col])));
      if (bad.length === 0) continue;

      const nullable = columns.get(fk.table)!.get(col)!.nullable;
      const missingTable = !tables.has(fk.refTable);
      if (missingTable && nullable) {
        // Expected for older formats: the referenced table wasn't backed up at all. Same as if its rows were deleted.
        for (const r of bad) r[col] = null;
        notes.push(`${fk.table}.${col}: cleared ${bad.length} link(s) to "${fk.refTable}", which this backup doesn't contain.`);
        changed = true;
        continue;
      }
      const what = nullable
        ? `${bad.length} row(s) whose ${col} points at a missing ${fk.refTable} row — the link is cleared`
        : `${bad.length} row(s) whose required ${col} points at a missing ${fk.refTable} row — the rows are left out`;
      if (!fixOrphans) {
        orphanReport.push(`  ${fk.table}: ${what}`);
        continue;
      }
      if (nullable) for (const r of bad) r[col] = null;
      else t.rows = t.rows.filter((r) => !bad.includes(r));
      notes.push(`${fk.table}: ${what}.`);
      changed = true;
    }
    if (orphanReport.length > 0) break;
  }
  if (orphanReport.length > 0) {
    fail(
      `The backup has rows that point at rows it doesn't contain (written while the backup ran):\n${orphanReport.join("\n")}\n` +
        `Re-run with --fix-orphans to restore without them.`,
    );
  }

  // ---------- the restore itself: one transaction ----------
  await db.query("BEGIN");
  try {
    const cleared: string[] = [];
    for (const t of [...order].reverse()) {
      // Only rows the migrations seeded (e.g. default role permissions): the live-data check passed above.
      const res = await db.query(`delete from ${q(t)}`);
      if ((res.rowCount ?? 0) > 0) cleared.push(`${t} (${res.rowCount})`);
    }
    if (cleared.length > 0) console.log(`Replaced rows the migrations had seeded in: ${cleared.join(", ")}`);

    for (const t of order) {
      const { rows } = tables.get(t)!;
      if (rows.length === 0) continue;
      const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].map(q).join(", ");
      // json_populate_recordset casts each value to its column's type (timestamps, numerics, enums, json). Columns
      // missing from the file take their defaults. One statement per table, so self-references resolve.
      await db.query(
        `insert into ${q(t)} (${cols}) select ${cols} from json_populate_recordset(null::${q(t)}, $1::json)`,
        [JSON.stringify(rows)],
      );
    }

    console.log("\nTable                          rows");
    let mismatch = false;
    for (const t of order) {
      const expected = tables.get(t)!.rows.length;
      const { rows } = await db.query<{ n: string }>(`select count(*)::text as n from ${q(t)}`);
      const actual = Number(rows[0].n);
      if (actual !== expected) mismatch = true;
      console.log(`  ${t.padEnd(28)} ${String(actual).padStart(6)}${actual === expected ? "" : `  ✗ expected ${expected}`}`);
    }
    if (mismatch) throw new Error("Row counts after the restore don't match the backup.");

    // An older file's flat task templates (one row per task, by category) become templates with sub-tasks.
    if ((tables.get("task_templates")?.rows.length ?? 0) > 0 && !tables.has("task_template_items")) {
      await db.query(CONVERT_FLAT_TASK_TEMPLATES);
      const { rows } = await db.query<{ t: string; i: string }>(
        `select (select count(*) from task_templates)::text as t, (select count(*) from task_template_items)::text as i`,
      );
      notes.push(
        `task templates from this older backup were converted to the current format: ${rows[0].t} templates with ${rows[0].i} sub-tasks`,
      );
    }

    if (dryRun) {
      await db.query("ROLLBACK");
      console.log("\n✓ Dry run passed: the backup restores cleanly into this database. Everything was rolled back.");
    } else {
      await db.query("COMMIT");
      console.log(`\n✓ Restored ${order.reduce((n, t) => n + tables.get(t)!.rows.length, 0)} rows into ${host}/${database}.`);
    }
  } catch (err) {
    await db.query("ROLLBACK").catch(() => {});
    fail(`The restore failed and was rolled back; the database is as it was.\n  ${err instanceof Error ? err.message : String(err)}`);
  }

  const untouched = [...dbTables].filter((t) => !tables.has(t)).sort();
  for (const n of notes) console.log(`  note: ${n}`);
  if (untouched.length > 0) console.log(`  note: not in this backup, left as they were: ${untouched.join(", ")}`);
  if (!dryRun) {
    console.log("  note: Admin → Backups starts with an empty history; the stored files are still in Vercel Blob.");
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
