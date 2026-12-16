import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { blobStorageReady } from "@/lib/bug-image-upload";
import { backupEncryptionReady } from "@/lib/backup";
import { createBackup, deleteBackup } from "@/lib/actions/backups";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { DeleteBackupButton } from "./delete-backup-button";

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function totalRows(counts: unknown): number {
  if (counts && typeof counts === "object") {
    return Object.values(counts as Record<string, unknown>).reduce<number>(
      (sum, v) => sum + (typeof v === "number" ? v : 0),
      0,
    );
  }
  return 0;
}

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Dubai",
});

export default async function BackupsPage() {
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user)) {
    redirect("/");
  }

  const backups = await prisma.backup.findMany({
    orderBy: { createdAt: "desc" },
    include: { createdBy: { select: { name: true } } },
  });
  const storageReady = blobStorageReady();
  const encryptionReady = backupEncryptionReady();

  return (
    <div className="page-md">
      <PageHeader
        title="Backups"
        description={
          <>
            Create a complete snapshot of the database — every table, as one JSON file. Download a
            copy to your machine, or store one securely in Vercel Blob. The stored copy is private
            {encryptionReady ? " and encrypted at rest" : ""}, and contains all data (including
            password hashes), so keep downloaded files somewhere safe. This is a logical export for
            safety and migration; your database provider&apos;s own automated backups remain the
            primary recovery path.
          </>
        }
      />

      <div className="mt-6 flex flex-col gap-4 rounded-lg border border-gs-gray/15 bg-white p-6">
        <div className="flex flex-wrap items-center gap-3">
          <a href="/admin/backups/download" className="btn btn-secondary">
            Download a backup
          </a>

          <ActionForm action={createBackup} successMessage="">
            <SubmitButton pendingLabel="Creating…" className="btn btn-primary">
              Create &amp; store a backup
            </SubmitButton>
          </ActionForm>
        </div>

        <p className="text-xs text-gs-gray">
          {storageReady ? (
            <>
              Stored backups go to Vercel Blob (private).{" "}
              {encryptionReady
                ? "They are encrypted at rest with AES-256-GCM."
                : "Set BACKUP_ENCRYPTION_KEY to also encrypt them at rest."}
            </>
          ) : (
            <>
              Storage isn&apos;t set up on this environment — connect Vercel Blob
              (BLOB_READ_WRITE_TOKEN) to store copies. Download still works without it.
            </>
          )}
        </p>
      </div>

      <div className="mt-8">
        <h2 className="text-sm font-semibold uppercase text-gs-gray">Stored backups</h2>
        <div className="mt-3 flex flex-col gap-2">
          {backups.length === 0 && (
            <p className="text-sm text-gs-gray">
              No stored backups yet. Use “Create &amp; store a backup” above to make one.
            </p>
          )}
          {backups.map((b) => {
            const deleteWithId = deleteBackup.bind(null, b.id);
            return (
              <div key={b.id} className="rounded-md border border-gs-gray/15 bg-white px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0">
                    <span className="font-medium">{dateFmt.format(b.createdAt)}</span>
                    <span className="ml-2 text-gs-gray">
                      {formatBytes(b.sizeBytes)} · {totalRows(b.rowCounts).toLocaleString()} rows
                      {b.encrypted ? " · encrypted" : ""} · by {b.createdBy.name}
                    </span>
                  </span>
                  <div className="flex items-center gap-3">
                    {b.pathname ? (
                      <a
                        href={`/admin/backups/${b.id}/download`}
                        className="text-xs text-gs-gray hover:text-gs-black hover:underline"
                      >
                        Download
                      </a>
                    ) : (
                      <span className="text-xs text-gs-gray/60">Download-only</span>
                    )}
                    <DeleteBackupButton filename={b.filename} action={deleteWithId} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
