import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { readStoredBackup } from "@/lib/backup";

// Download a previously stored backup: fetch it from Vercel Blob (private), decrypt if it was
// encrypted at rest, and stream the plaintext JSON to the Admin. Gated to Admin, never cached.
export async function GET(_req: NextRequest, ctx: RouteContext<"/admin/backups/[id]/download">) {
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user)) {
    return new Response("Forbidden", { status: 403 });
  }

  const { id } = await ctx.params;
  const backup = await prisma.backup.findUnique({ where: { id } });
  if (!backup) {
    return new Response("Not found", { status: 404 });
  }

  let plaintext: Buffer;
  try {
    plaintext = await readStoredBackup(backup);
  } catch (err) {
    console.error("[backup] stored download failed", err);
    const message = err instanceof Error && err.constructor === Error ? err.message : "Backup could not be read.";
    return new Response(message, { status: 500 });
  }

  // The on-disk name carries a `.enc` suffix for the encrypted blob; the download is decrypted JSON.
  const downloadName = backup.filename.replace(/\.enc$/, "");

  return new Response(plaintext.toString("utf8"), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${downloadName}"`,
      "Cache-Control": "no-store",
    },
  });
}
