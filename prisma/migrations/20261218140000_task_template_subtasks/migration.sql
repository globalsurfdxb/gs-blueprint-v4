-- Task Templates become a named piece of work with sub-tasks (see TaskTemplate in schema.prisma).
--
-- Each existing category of single-task templates becomes ONE template named after the category; its tasks
-- become that template's sub-tasks, in the same order. Frequency and suggested owner move up to the template
-- (the most common value in the category — in practice each category has just one). Priority, instructions and
-- "assign to the Lead" are no longer used: every task added from a template now goes to the group's Lead.
-- A task hidden inside a category that is still shown is left out (it was hidden from the picker already); a
-- category whose tasks were all hidden becomes a hidden template with all of them.
--
-- Tasks already created from the old single-task templates stay exactly as they are and stop pointing at a
-- template. The old columns (category, assign_to_lead, instructions, priority) are kept, unused, so the release
-- before this one keeps working while this migration runs ahead of its deploy; drop them in a later migration.
-- prisma/restore-backup.ts repeats steps 2-4 for backups made before this change.

-- 1. The sub-task table.
CREATE TABLE "task_template_items" (
    "id" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "task_template_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "task_template_items_template_id_sort_order_idx" ON "task_template_items"("template_id", "sort_order");

ALTER TABLE "task_template_items" ADD CONSTRAINT "task_template_items_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "task_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. One template per team and category. The id is derived from the two, so step 3 can find it.
INSERT INTO "task_templates" (
    "id", "pod_id", "name", "frequency", "default_owner_label", "sort_order", "active",
    "created_at", "updated_at", "category", "assign_to_lead", "priority"
)
SELECT
    'tpl' || md5("pod_id" || ':' || "category"),
    "pod_id",
    "category",
    mode() WITHIN GROUP (ORDER BY "frequency"),
    mode() WITHIN GROUP (ORDER BY "default_owner_label"),
    (row_number() OVER (PARTITION BY "pod_id" ORDER BY "category") - 1)::int,
    bool_or("active"),
    min("created_at"),
    CURRENT_TIMESTAMP,
    "category",
    true,
    'MEDIUM'
FROM "task_templates"
GROUP BY "pod_id", "category";

-- 3. Each old single-task template becomes a sub-task of its category's template.
INSERT INTO "task_template_items" ("id", "template_id", "name", "sort_order")
SELECT
    'tti' || md5(o."id"),
    n."id",
    o."name",
    (row_number() OVER (PARTITION BY n."id" ORDER BY o."sort_order", o."name", o."id") - 1)::int
FROM "task_templates" o
JOIN "task_templates" n ON n."id" = 'tpl' || md5(o."pod_id" || ':' || o."category")
WHERE o."id" <> n."id" AND (o."active" OR NOT n."active");

-- 4. Retire the old single-task templates: tasks made from them keep everything but the link.
UPDATE "tasks" SET "source_template_id" = NULL
WHERE "source_template_id" IN (
    SELECT "id" FROM "task_templates" WHERE "id" <> 'tpl' || md5("pod_id" || ':' || "category")
);

DELETE FROM "task_templates" WHERE "id" <> 'tpl' || md5("pod_id" || ':' || "category");

-- 5. Templates are no longer grouped by category.
DROP INDEX "task_templates_pod_id_active_category_sort_order_idx";

CREATE INDEX "task_templates_pod_id_active_sort_order_idx" ON "task_templates"("pod_id", "active", "sort_order");

ALTER TABLE "task_templates" ALTER COLUMN "category" SET DEFAULT '';
