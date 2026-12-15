-- Task Templates no longer have "How often" or a suggested owner: a template is just its sprint name and its
-- sub-tasks. Both columns stay, unused, alongside the other legacy ones (category, assign_to_lead, instructions,
-- priority), so the release before keeps working while the migrations run ahead of the deploy. frequency is
-- NOT NULL, so it gets a default: new templates leave it out. Drop the legacy columns in a later migration.
ALTER TABLE "task_templates" ALTER COLUMN "frequency" SET DEFAULT 'MONTHLY';
