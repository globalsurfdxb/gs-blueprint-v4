-- Per-user Dashboard access, Admin-settable (Admin → Users). Grants the oversight dashboard to a
-- role that doesn't get one by default (e.g. an Account Manager). Additive, defaults to false for
-- everyone, so no one gains or loses anything until an Admin ticks it. Admins and Cluster Heads
-- keep their dashboard regardless of this flag.

ALTER TABLE "users" ADD COLUMN "dashboard_access" BOOLEAN NOT NULL DEFAULT false;
