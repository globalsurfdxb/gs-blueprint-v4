-- Admin-granted access to the oversight Reports for a user whose role doesn't get them by
-- default. Additive and safe: existing users default to false (no access change on deploy).
ALTER TABLE "users" ADD COLUMN "reports_access" BOOLEAN NOT NULL DEFAULT false;
