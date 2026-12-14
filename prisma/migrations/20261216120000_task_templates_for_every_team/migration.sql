-- Task Templates for every team: generalises the SEO Task Catalog (v1.30) so each team (pod) can keep
-- its own templates and add them to a project or straight into a sprint.
--
-- Additive only. Two new columns on task_templates (with defaults), one backfill, two role rows.
-- Re-runnable: IF NOT EXISTS / ON CONFLICT DO NOTHING; the backfill only ever sets the flag to true.
-- Requires 20261215120000_role_permissions (the role_permissions table).

-- Set: a task created from this template is assigned to the target group's Lead. Off: left unassigned
-- for the Lead to allocate.
ALTER TABLE "task_templates" ADD COLUMN IF NOT EXISTS "assign_to_lead" BOOLEAN NOT NULL DEFAULT false;

-- Optional how-to, copied onto each task created from the template.
ALTER TABLE "task_templates" ADD COLUMN IF NOT EXISTS "instructions" TEXT;

-- The SEO catalog auto-assigned entries whose owner label was "SEO Team Lead" to the group's Lead.
-- That rule is now the assign_to_lead flag, so those entries keep exactly the same behaviour.
UPDATE "task_templates" SET "assign_to_lead" = true WHERE "default_owner_label" = 'SEO Team Lead';

-- Leads and Cluster Heads manage their own team's templates by default. An Admin can change this in
-- Admin → Roles & Permissions. (Admin always can; it is never stored.)
INSERT INTO "role_permissions" ("id", "role", "permission") VALUES
    (gen_random_uuid()::text, 'LEAD', 'MANAGE_TASK_TEMPLATES'),
    (gen_random_uuid()::text, 'CLUSTER_HEAD', 'MANAGE_TASK_TEMPLATES')
ON CONFLICT ("role", "permission") DO NOTHING;
