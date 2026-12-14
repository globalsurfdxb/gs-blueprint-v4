-- Role permissions: the account-wide permissions each base role grants, now editable by an Admin
-- (Admin → Roles & Permissions) instead of being hard-coded per role.
--
-- Additive only: one new table, nothing existing is changed. The rows below reproduce exactly what
-- each role could do before this release, so no one's access changes when it is applied:
--   Cluster Head            → Dashboard, Reports, Hours report
--   Account/Client Services → Reports, Hours report   (only ACS users with a cluster, enforced in code)
--   Lead                    → Hours report
--   Contributor             → Hours report
--   Accountant              → Create Projects, Create Clients
-- Admin is never stored: an Admin always holds every permission.
-- Re-runnable: ON CONFLICT DO NOTHING.

CREATE TABLE "role_permissions" (
    "id" TEXT NOT NULL,
    "role" "RoleName" NOT NULL,
    "permission" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "role_permissions_role_permission_key" ON "role_permissions"("role", "permission");

INSERT INTO "role_permissions" ("id", "role", "permission") VALUES
    (gen_random_uuid()::text, 'CLUSTER_HEAD', 'VIEW_DASHBOARD'),
    (gen_random_uuid()::text, 'CLUSTER_HEAD', 'VIEW_REPORTS'),
    (gen_random_uuid()::text, 'CLUSTER_HEAD', 'VIEW_HOURS_REPORT'),
    (gen_random_uuid()::text, 'ACCOUNT_CLIENT_SERVICES', 'VIEW_REPORTS'),
    (gen_random_uuid()::text, 'ACCOUNT_CLIENT_SERVICES', 'VIEW_HOURS_REPORT'),
    (gen_random_uuid()::text, 'LEAD', 'VIEW_HOURS_REPORT'),
    (gen_random_uuid()::text, 'CONTRIBUTOR', 'VIEW_HOURS_REPORT'),
    (gen_random_uuid()::text, 'ACCOUNTANT', 'CREATE_PROJECTS'),
    (gen_random_uuid()::text, 'ACCOUNTANT', 'CREATE_CLIENTS')
ON CONFLICT ("role", "permission") DO NOTHING;
