import "server-only";
import crypto from "node:crypto";
import { put, del, get } from "@vercel/blob";
import { prisma } from "@/lib/prisma";
import { blobStorageReady } from "@/lib/bug-image-upload";
import { decryptBackup, encryptBackup } from "@/lib/backup-crypto";
import type { Prisma } from "@/generated/prisma/client";

// Admin-triggered database backup (PRD — Admin operations). A backup is a LOGICAL snapshot: every
// table read out and serialized to one JSON document. Two delivery paths share this module:
//   1. Download — streamed straight to the Admin's browser, never stored (works with no Blob).
//   2. Store    — the same JSON uploaded to Vercel Blob (private; AES-256-GCM encrypted at rest
//                 when BACKUP_ENCRYPTION_KEY is set), with a history row in the `backups` table.
//
// This is NOT a physical pg_dump — Vercel's serverless runtime has no pg_dump binary and tight
// time/memory limits. A file is restored into an EMPTY, freshly migrated database with
// prisma/restore-backup.ts (run by hand, never from the app). The managed Postgres provider's own
// automated backups / point-in-time restore stay the primary DR path.

// 2: adds rolePermissions, accessRoles, accessRolePermissions, userAccessRoles and taskTemplates, read from one
// consistent snapshot. Version 1 files lack those five tables; the restore script handles both.
// 3: adds customRoles, customRolePermissions, roleAccessRoles (and userRoles.customRoleId) and taskTemplateItems
//    (task templates became a name with sub-tasks; the restore script converts older files' flat templates).
export const BACKUP_SCHEMA_VERSION = 3;

// Serialize BigInt safely. Prisma Decimal (maxAllocatedHours, capacityHoursPerWeek) and Date both
// already serialize via their own toJSON (Decimal → string, Date → ISO), so only BigInt needs help.
function replacer(_key: string, value: unknown) {
  return typeof value === "bigint" ? value.toString() : value;
}

type TableReader = { key: string; read: () => Prisma.PrismaPromise<unknown[]> };

/**
 * Every table in a snapshot, in parent-before-child order, so the file can be restored without tripping foreign
 * keys (see prisma/restore-backup.ts). Keyed by EVERY model in the schema: the `satisfies` below fails the build
 * when a model is added and not listed here, so a new table can't silently go missing from backups — five did
 * before schema version 2. `key` is the table's name in the backup file; never rename one, or older files stop
 * matching.
 */
const TABLES = {
  User: { key: "users", read: () => prisma.user.findMany() },
  RolePermission: { key: "rolePermissions", read: () => prisma.rolePermission.findMany() },
  AccessRole: { key: "accessRoles", read: () => prisma.accessRole.findMany() },
  AccessRolePermission: { key: "accessRolePermissions", read: () => prisma.accessRolePermission.findMany() },
  UserAccessRole: { key: "userAccessRoles", read: () => prisma.userAccessRole.findMany() },
  CustomRole: { key: "customRoles", read: () => prisma.customRole.findMany() },
  CustomRolePermission: { key: "customRolePermissions", read: () => prisma.customRolePermission.findMany() },
  RoleAccessRole: { key: "roleAccessRoles", read: () => prisma.roleAccessRole.findMany() },
  Cluster: { key: "clusters", read: () => prisma.cluster.findMany() },
  Pod: { key: "pods", read: () => prisma.pod.findMany() },
  TaskTemplate: { key: "taskTemplates", read: () => prisma.taskTemplate.findMany() },
  TaskTemplateItem: { key: "taskTemplateItems", read: () => prisma.taskTemplateItem.findMany() },
  UserRole: { key: "userRoles", read: () => prisma.userRole.findMany() },
  UserRolePod: { key: "userRolePods", read: () => prisma.userRolePod.findMany() },
  Industry: { key: "industries", read: () => prisma.industry.findMany() },
  ServiceType: { key: "serviceTypes", read: () => prisma.serviceType.findMany() },
  ContentType: { key: "contentTypes", read: () => prisma.contentType.findMany() },
  Client: { key: "clients", read: () => prisma.client.findMany() },
  Project: { key: "projects", read: () => prisma.project.findMany() },
  ProjectPage: { key: "projectPages", read: () => prisma.projectPage.findMany() },
  ProjectMember: { key: "projectMembers", read: () => prisma.projectMember.findMany() },
  Milestone: { key: "milestones", read: () => prisma.milestone.findMany() },
  MonthlyBrief: { key: "monthlyBriefs", read: () => prisma.monthlyBrief.findMany() },
  BugSprint: { key: "bugSprints", read: () => prisma.bugSprint.findMany() },
  Sprint: { key: "sprints", read: () => prisma.sprint.findMany() },
  ProjectAttachment: { key: "projectAttachments", read: () => prisma.projectAttachment.findMany() },
  TaskGroup: { key: "taskGroups", read: () => prisma.taskGroup.findMany() },
  TaskGroupCoLead: { key: "taskGroupCoLeads", read: () => prisma.taskGroupCoLead.findMany() },
  LeadCoLeadLink: { key: "leadCoLeadLinks", read: () => prisma.leadCoLeadLink.findMany() },
  Task: { key: "tasks", read: () => prisma.task.findMany() },
  TaskStatusEvent: { key: "taskStatusEvents", read: () => prisma.taskStatusEvent.findMany() },
  BugImage: { key: "bugImages", read: () => prisma.bugImage.findMany() },
  TimeLog: { key: "timeLogs", read: () => prisma.timeLog.findMany() },
  Comment: { key: "comments", read: () => prisma.comment.findMany() },
  TaskAttachment: { key: "taskAttachments", read: () => prisma.taskAttachment.findMany() },
  SprintResult: { key: "sprintResults", read: () => prisma.sprintResult.findMany() },
  KpiSnapshot: { key: "kpiSnapshots", read: () => prisma.kpiSnapshot.findMany() },
  Notification: { key: "notifications", read: () => prisma.notification.findMany() },
  StudioTicket: { key: "studioTickets", read: () => prisma.studioTicket.findMany() },
  // Deliberately left out: a backup doesn't need to contain the list of past backups.
  Backup: null,
} satisfies Record<Prisma.ModelName, TableReader | null>;

/**
 * Read every table from ONE consistent snapshot (a Repeatable Read transaction). Read in parallel without one, a
 * row written mid-backup could be captured without the row it points to (a comment on a task that wasn't read
 * yet), and that file would then fail to restore.
 */
async function readAllTables(): Promise<Record<string, unknown[]>> {
  const all: (TableReader | null)[] = Object.values(TABLES);
  const readers = all.filter((t): t is TableReader => t !== null);
  const rows = await prisma.$transaction(
    readers.map((t) => t.read()),
    { isolationLevel: "RepeatableRead" },
  );
  return Object.fromEntries(readers.map((t, i) => [t.key, rows[i]]));
}

export type BackupMeta = {
  app: "gs-blueprint";
  schemaVersion: number;
  generatedAt: string;
  rowCounts: Record<string, number>;
  checksum: string;
};

/** A filename-safe UTC timestamp, e.g. 2026-12-09-14-30-00. */
function timestampForName(d = new Date()) {
  return d.toISOString().replace(/\.\d+Z$/, "").replace(/[:T]/g, "-");
}

/**
 * Build the complete snapshot as a JSON string plus its metadata. The checksum is the SHA-256 of
 * the data payload (not the wrapper), so a downloaded file can be integrity-checked later.
 */
export async function buildSnapshotJson(): Promise<{ json: string; meta: BackupMeta; filename: string }> {
  const data = await readAllTables();

  const rowCounts: Record<string, number> = {};
  for (const [table, rows] of Object.entries(data)) rowCounts[table] = (rows as unknown[]).length;

  const checksum = crypto.createHash("sha256").update(JSON.stringify(data, replacer)).digest("hex");

  const meta: BackupMeta = {
    app: "gs-blueprint",
    schemaVersion: BACKUP_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    rowCounts,
    checksum,
  };

  const json = JSON.stringify({ meta, data }, replacer);
  const filename = `gs-blueprint-backup-${timestampForName()}.json`;
  return { json, meta, filename };
}

// ---------- Encryption (optional, at-rest for the stored copy) ----------

export function backupEncryptionReady() {
  return !!process.env.BACKUP_ENCRYPTION_KEY;
}

// The format lives in backup-crypto.ts, shared with the restore script (prisma/restore-backup.ts).
function configuredKey(): string {
  const secret = process.env.BACKUP_ENCRYPTION_KEY;
  if (!secret) throw new Error("BACKUP_ENCRYPTION_KEY is not set.");
  return secret;
}

const encrypt = (plaintext: Buffer) => encryptBackup(plaintext, configuredKey());
const decrypt = (buf: Buffer) => decryptBackup(buf, configuredKey());

// ---------- Stored copy (Vercel Blob) ----------

export const BLOB_NOT_READY_MESSAGE =
  "Backup storage isn't set up on this environment yet. Connect Vercel Blob (BLOB_READ_WRITE_TOKEN) to store a copy, or use Download to save one to your machine.";

/**
 * Build a snapshot, upload it to Vercel Blob (private, encrypted when a key is configured), and
 * record a history row. Returns the created row. Throws a user-facing message if Blob isn't set up.
 */
export async function createAndStoreBackup(userId: string) {
  if (!blobStorageReady()) throw new Error(BLOB_NOT_READY_MESSAGE);

  const { json, meta, filename } = await buildSnapshotJson();
  const plaintext = Buffer.from(json, "utf8");
  const encrypted = backupEncryptionReady();
  const body = encrypted ? encrypt(plaintext) : plaintext;
  const storedName = encrypted ? `${filename}.enc` : filename;

  let blob: Awaited<ReturnType<typeof put>>;
  try {
    blob = await put(`backups/${storedName}`, body, {
      access: "private",
      addRandomSuffix: true,
      contentType: encrypted ? "application/octet-stream" : "application/json",
    });
  } catch (err) {
    console.error("[backup] blob upload failed", err);
    throw new Error("The backup couldn't be uploaded to storage. Please try again.");
  }

  return prisma.backup.create({
    data: {
      filename: storedName,
      pathname: blob.pathname,
      url: blob.url,
      sizeBytes: body.length,
      rowCounts: meta.rowCounts,
      encrypted,
      checksum: meta.checksum,
      createdById: userId,
    },
  });
}

/** Fetch a stored backup's bytes, decrypting when needed. Returns the plaintext JSON buffer. */
export async function readStoredBackup(b: { pathname: string | null; encrypted: boolean }): Promise<Buffer> {
  if (!b.pathname) throw new Error("This backup was download-only — there's no stored copy to fetch.");
  if (!blobStorageReady()) throw new Error("Backup storage isn't configured on this environment.");

  const res = await get(b.pathname, { access: "private" });
  if (!res || res.statusCode !== 200 || !res.stream) throw new Error("Stored backup not found.");

  const raw = Buffer.from(await new Response(res.stream).arrayBuffer());
  return b.encrypted ? decrypt(raw) : raw;
}

/** Best-effort removal of the stored blob (used before deleting the history row). */
export async function deleteStoredBlob(pathname: string | null) {
  if (!pathname || !blobStorageReady()) return;
  try {
    await del(pathname);
  } catch (err) {
    console.error("[backup] blob delete failed", err);
  }
}
