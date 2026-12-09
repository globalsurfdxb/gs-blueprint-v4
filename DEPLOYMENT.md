# Deployment (Vercel)

GS Blueprint is a Next.js 16 (App Router) app using Prisma 7 + PostgreSQL.

## Environment variables (set in Vercel → Project → Settings → Environment Variables)

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (e.g. a Neon/Supabase/RDS Postgres). Used by Prisma. |
| `NEXTAUTH_SECRET` | Secret used to sign/verify the `gsd_session` JWT. Generate a strong random value. |
| `NEXTAUTH_URL` | The deployed base URL (e.g. `https://your-app.vercel.app`). |
| `CRON_SECRET` | Bearer token protecting the cron job routes. Vercel automatically sends `Authorization: Bearer $CRON_SECRET` to scheduled cron requests when this is set. |
| `BLOB_READ_WRITE_TOKEN` | Auto-provisioned when you connect a **Vercel Blob** store (Storage tab). Required for bug-image uploads and for storing database backups (`@vercel/blob`). |
| `BACKUP_ENCRYPTION_KEY` | *Optional.* Any strong passphrase. When set, stored database backups (Admin → Backups) are encrypted at rest with AES-256-GCM. Without it, stored backups are private but unencrypted. Keep this value safe and unchanged — a backup encrypted with one key cannot be read with another. |

## Build

The Prisma client is generated into `src/generated/prisma`, which is **gitignored**.
`package.json` has a `postinstall: prisma generate` hook, so Vercel regenerates it
after `npm install` — no manual step needed. Build command stays the default `next build`.

## Database migrations

Migrations live in `prisma/migrations` (hand-authored, additive). Run against the
production database **once per deploy that adds a migration**:

```bash
DATABASE_URL="<prod-url>" npx prisma migrate deploy
```

Run this before/at release time (e.g. as a Vercel deploy hook or manually). Do **not**
use `prisma migrate dev` against production.

## Scheduled jobs (Vercel Cron)

`vercel.json` schedules two daily notification sweeps (PRD 8.7):

- `/api/jobs/overdue-sweep` — 03:00 UTC (07:00 Dubai)
- `/api/jobs/due-tomorrow-sweep` — 14:00 UTC (18:00 Dubai)

Adjust the cadence in `vercel.json` as needed. Both require `CRON_SECRET` to be set.

## Database backups

Admins have a **Backups** page (Admin → Backups) that creates a logical snapshot of the whole
database as a single JSON file. Two paths:

- **Download** — streams the snapshot straight to the Admin's machine. Works with no extra setup.
- **Create & store** — uploads the snapshot to Vercel Blob as a **private** object (encrypted at
  rest when `BACKUP_ENCRYPTION_KEY` is set), and records it in the `backups` table with a history
  list to re-download or delete. Requires `BLOB_READ_WRITE_TOKEN`.

This is a logical export for convenience and migration — it is **not** a physical `pg_dump` and not
a one-click restore (Vercel's serverless runtime has no `pg_dump` and tight time/memory limits).
Every snapshot contains all data, **including password hashes**, so treat the files as secrets. For
disaster recovery, rely on your managed Postgres provider's own automated backups / point-in-time
recovery as the primary path; this feature is a convenient second line.

## First-run data

The app expects seeded org structure (clusters, pods, roles, users). Point it at the
existing database, or seed a fresh one before first use.
