"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { runAction } from "@/lib/run-action";
import { createAndStoreBackup, deleteStoredBlob } from "@/lib/backup";

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user)) {
    throw new Error("Only a Super Admin can use backups.");
  }
  return user;
}

/** Create a full snapshot and store it in Vercel Blob, recording a history row. Admin only. */
export async function createBackup() {
  return runAction(async () => {
    const admin = await requireAdmin();
    await createAndStoreBackup(admin.id);
    revalidatePath("/admin/backups");
    return { ok: true as const, notice: "Backup created and stored." };
  });
}

/** Delete a stored backup — removes the Blob object (best-effort) and the history row. Admin only. */
export async function deleteBackup(backupId: string) {
  return runAction(async () => {
    await requireAdmin();
    const backup = await prisma.backup.findUnique({ where: { id: backupId } });
    if (!backup) return { ok: true as const }; // already gone — nothing to do

    await deleteStoredBlob(backup.pathname);
    await prisma.backup.delete({ where: { id: backupId } });

    revalidatePath("/admin/backups");
    return { ok: true as const };
  });
}
