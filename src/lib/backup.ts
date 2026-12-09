import "server-only";
import crypto from "node:crypto";
import { put, del, get } from "@vercel/blob";
import { prisma } from "@/lib/prisma";
import { blobStorageReady } from "@/lib/bug-image-upload";

// Admin-triggered database backup (PRD — Admin operations). A backup is a LOGICAL snapshot: every
// table read out and serialized to one JSON document. Two delivery paths share this module:
//   1. Download — streamed straight to the Admin's browser, never stored (works with no Blob).
//   2. Store    — the same JSON uploaded to Vercel Blob (private; AES-256-GCM encrypted at rest
//                 when BACKUP_ENCRYPTION_KEY is set), with a history row in the `backups` table.
//
// This is NOT a physical pg_dump and NOT a drop-in restore — Vercel's serverless runtime has no
// pg_dump binary and tight time/memory limits. Treat it as a portable export for safety and
// migration; the managed Postgres provider's own automated backups stay the primary DR path.

export const BACKUP_SCHEMA_VERSION = 1;

// Serialize BigInt safely. Prisma Decimal (maxAllocatedHours, capacityHoursPerWeek) and Date both
// already serialize via their own toJSON (Decimal → string, Date → ISO), so only BigInt needs help.
function replacer(_key: string, value: unknown) {
  return typeof value === "bigint" ? value.toString() : value;
}

/**
 * Read every table in one shot. Order is parent-before-child so the JSON is also usable by a
 * future importer that must insert rows without tripping foreign keys. `Backup` itself is
 * deliberately excluded — a backup doesn't need to contain the list of past backups.
 */
async function readAllTables() {
  const [
    users,
    clusters,
    pods,
    userRoles,
    userRolePods,
    industries,
    serviceTypes,
    contentTypes,
    clients,
    projects,
    projectPages,
    projectMembers,
    milestones,
    monthlyBriefs,
    bugSprints,
    sprints,
    projectAttachments,
    taskGroups,
    tasks,
    taskStatusEvents,
    bugImages,
    timeLogs,
    comments,
    taskAttachments,
    notifications,
    studioTickets,
  ] = await Promise.all([
    prisma.user.findMany(),
    prisma.cluster.findMany(),
    prisma.pod.findMany(),
    prisma.userRole.findMany(),
    prisma.userRolePod.findMany(),
    prisma.industry.findMany(),
    prisma.serviceType.findMany(),
    prisma.contentType.findMany(),
    prisma.client.findMany(),
    prisma.project.findMany(),
    prisma.projectPage.findMany(),
    prisma.projectMember.findMany(),
    prisma.milestone.findMany(),
    prisma.monthlyBrief.findMany(),
    prisma.bugSprint.findMany(),
    prisma.sprint.findMany(),
    prisma.projectAttachment.findMany(),
    prisma.taskGroup.findMany(),
    prisma.task.findMany(),
    prisma.taskStatusEvent.findMany(),
    prisma.bugImage.findMany(),
    prisma.timeLog.findMany(),
    prisma.comment.findMany(),
    prisma.taskAttachment.findMany(),
    prisma.notification.findMany(),
    prisma.studioTicket.findMany(),
  ]);

  return {
    users,
    clusters,
    pods,
    userRoles,
    userRolePods,
    industries,
    serviceTypes,
    contentTypes,
    clients,
    projects,
    projectPages,
    projectMembers,
    milestones,
    monthlyBriefs,
    bugSprints,
    sprints,
    projectAttachments,
    taskGroups,
    tasks,
    taskStatusEvents,
    bugImages,
    timeLogs,
    comments,
    taskAttachments,
    notifications,
    studioTickets,
  };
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

/** Derive a 32-byte AES key from the configured passphrase, so any string value works as the key. */
function encryptionKey(): Buffer {
  const secret = process.env.BACKUP_ENCRYPTION_KEY;
  if (!secret) throw new Error("BACKUP_ENCRYPTION_KEY is not set.");
  return crypto.createHash("sha256").update(secret).digest();
}

// Layout of an encrypted blob: [ 12-byte IV | 16-byte GCM auth tag | ciphertext ].
function encrypt(plaintext: Buffer): Buffer {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]);
}

function decrypt(buf: Buffer): Buffer {
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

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
