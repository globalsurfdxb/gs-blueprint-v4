import { getCurrentUser } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/permissions";
import { buildSnapshotJson } from "@/lib/backup";

// Direct, unstored backup: build a complete snapshot and stream it to the Admin as a file download.
// Never cached, and gated to Admin — the file contains every table, including password hashes.
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user)) {
    return new Response("Forbidden", { status: 403 });
  }

  const { json, filename } = await buildSnapshotJson();

  return new Response(json, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
