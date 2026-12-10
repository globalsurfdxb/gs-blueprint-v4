-- Retire the three legacy per-user access flags: users.is_qa, users.dashboard_access, users.reports_access.
--
-- Their switches are no longer on the user form, so access granted through them could not be seen or removed in the
-- app. Every user with one of them on is given an equivalent Access Role instead, where an Admin can see and revoke
-- it like any other grant; from this release on the app reads only Access Roles.
--
--   is_qa            -> "QA Testers"        (QA_CLOSE_BUGS)   — same role prisma/migrate-qa-to-access-role.ts used
--   dashboard_access -> "Dashboard Viewers" (VIEW_DASHBOARD)
--   reports_access   -> "Report Viewers"    (VIEW_REPORTS)
--
-- Data only, and safe to re-run: roles are matched by name, permissions by (role, permission), memberships by
-- (user, role). A role is only created when at least one user has that flag. An existing role with the same name is
-- reused only if it grants nothing beyond that one permission, so this can never hand anyone extra access.
--
-- The flag columns are left in place, unread: the previous release (which still reads them) keeps working between
-- this migration and the new code going live.

-- QA Testers ---------------------------------------------------------------------------------------------------------
INSERT INTO "access_roles" ("id", "name", "description", "created_at", "updated_at")
SELECT gen_random_uuid()::text, 'QA Testers', 'Close or reopen bugs after retest (moved from the per-user QA flag).',
       CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "users" WHERE "is_qa")
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "access_role_permissions" ("id", "access_role_id", "permission")
SELECT gen_random_uuid()::text, ar."id", 'QA_CLOSE_BUGS'
FROM "access_roles" ar
WHERE ar."name" = 'QA Testers'
  AND EXISTS (SELECT 1 FROM "users" WHERE "is_qa")
  AND NOT EXISTS (SELECT 1 FROM "access_role_permissions" p WHERE p."access_role_id" = ar."id" AND p."permission" <> 'QA_CLOSE_BUGS')
ON CONFLICT ("access_role_id", "permission") DO NOTHING;

INSERT INTO "user_access_roles" ("id", "user_id", "access_role_id", "created_at")
SELECT gen_random_uuid()::text, u."id", ar."id", CURRENT_TIMESTAMP
FROM "users" u
JOIN "access_roles" ar ON ar."name" = 'QA Testers'
WHERE u."is_qa"
  AND NOT EXISTS (SELECT 1 FROM "access_role_permissions" p WHERE p."access_role_id" = ar."id" AND p."permission" <> 'QA_CLOSE_BUGS')
ON CONFLICT ("user_id", "access_role_id") DO NOTHING;

-- Dashboard Viewers --------------------------------------------------------------------------------------------------
INSERT INTO "access_roles" ("id", "name", "description", "created_at", "updated_at")
SELECT gen_random_uuid()::text, 'Dashboard Viewers', 'Oversight Dashboard for their own cluster (moved from the per-user Dashboard access switch).',
       CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "users" WHERE "dashboard_access")
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "access_role_permissions" ("id", "access_role_id", "permission")
SELECT gen_random_uuid()::text, ar."id", 'VIEW_DASHBOARD'
FROM "access_roles" ar
WHERE ar."name" = 'Dashboard Viewers'
  AND EXISTS (SELECT 1 FROM "users" WHERE "dashboard_access")
  AND NOT EXISTS (SELECT 1 FROM "access_role_permissions" p WHERE p."access_role_id" = ar."id" AND p."permission" <> 'VIEW_DASHBOARD')
ON CONFLICT ("access_role_id", "permission") DO NOTHING;

INSERT INTO "user_access_roles" ("id", "user_id", "access_role_id", "created_at")
SELECT gen_random_uuid()::text, u."id", ar."id", CURRENT_TIMESTAMP
FROM "users" u
JOIN "access_roles" ar ON ar."name" = 'Dashboard Viewers'
WHERE u."dashboard_access"
  AND NOT EXISTS (SELECT 1 FROM "access_role_permissions" p WHERE p."access_role_id" = ar."id" AND p."permission" <> 'VIEW_DASHBOARD')
ON CONFLICT ("user_id", "access_role_id") DO NOTHING;

-- Report Viewers -----------------------------------------------------------------------------------------------------
INSERT INTO "access_roles" ("id", "name", "description", "created_at", "updated_at")
SELECT gen_random_uuid()::text, 'Report Viewers', 'Reports for their own cluster (moved from the per-user Reports access switch).',
       CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "users" WHERE "reports_access")
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "access_role_permissions" ("id", "access_role_id", "permission")
SELECT gen_random_uuid()::text, ar."id", 'VIEW_REPORTS'
FROM "access_roles" ar
WHERE ar."name" = 'Report Viewers'
  AND EXISTS (SELECT 1 FROM "users" WHERE "reports_access")
  AND NOT EXISTS (SELECT 1 FROM "access_role_permissions" p WHERE p."access_role_id" = ar."id" AND p."permission" <> 'VIEW_REPORTS')
ON CONFLICT ("access_role_id", "permission") DO NOTHING;

INSERT INTO "user_access_roles" ("id", "user_id", "access_role_id", "created_at")
SELECT gen_random_uuid()::text, u."id", ar."id", CURRENT_TIMESTAMP
FROM "users" u
JOIN "access_roles" ar ON ar."name" = 'Report Viewers'
WHERE u."reports_access"
  AND NOT EXISTS (SELECT 1 FROM "access_role_permissions" p WHERE p."access_role_id" = ar."id" AND p."permission" <> 'VIEW_REPORTS')
ON CONFLICT ("user_id", "access_role_id") DO NOTHING;
