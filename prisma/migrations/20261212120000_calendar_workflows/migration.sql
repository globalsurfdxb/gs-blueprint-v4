-- Content Calendar workflows. Additive: an entry can now run Content then Design (the original chain), Content and
-- Design together, or Design only. Existing tasks keep a null workflow, which the app reads as Content then Design,
-- so nothing already in production changes.

-- CreateEnum
CREATE TYPE "CalendarWorkflow" AS ENUM ('CONTENT_THEN_DESIGN', 'CONTENT_AND_DESIGN', 'DESIGN_ONLY');

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN "calendar_workflow" "CalendarWorkflow",
ADD COLUMN "paired_content_task_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "tasks_paired_content_task_id_key" ON "tasks"("paired_content_task_id");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_paired_content_task_id_fkey" FOREIGN KEY ("paired_content_task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;
