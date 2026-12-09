-- Admin-triggered database backups (logical JSON snapshots). One row per snapshot created from
-- Admin → Backups: a full export of every table, downloaded on the spot and/or stored in Vercel
-- Blob (private, optionally AES-256-GCM encrypted at rest). Additive — nothing else changes, and
-- no one gains or loses any capability until an Admin opens the new page.

CREATE TABLE "backups" (
    "id" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "pathname" TEXT,
    "url" TEXT,
    "size_bytes" INTEGER NOT NULL,
    "row_counts" JSONB NOT NULL,
    "encrypted" BOOLEAN NOT NULL DEFAULT false,
    "checksum" TEXT,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backups_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "backups_created_at_idx" ON "backups"("created_at");

ALTER TABLE "backups" ADD CONSTRAINT "backups_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
