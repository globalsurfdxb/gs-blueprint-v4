-- Task Catalog (SEO playbook, v1.30). Additive: a new per-discipline template library, plus a
-- nullable traceability column on tasks. Nothing existing is altered, and no capability changes
-- until an Admin seeds a catalog and someone uses the picker.

-- CreateEnum
CREATE TYPE "TaskTemplateFrequency" AS ENUM ('ONE_TIME', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'ONGOING', 'RECURRING', 'AS_NEEDED');

-- CreateTable
CREATE TABLE "task_templates" (
    "id" TEXT NOT NULL,
    "pod_id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "frequency" "TaskTemplateFrequency" NOT NULL,
    "default_owner_label" TEXT,
    "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_templates_pod_id_active_category_sort_order_idx" ON "task_templates"("pod_id", "active", "category", "sort_order");

-- AddForeignKey
ALTER TABLE "task_templates" ADD CONSTRAINT "task_templates_pod_id_fkey" FOREIGN KEY ("pod_id") REFERENCES "pods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN "source_template_id" TEXT;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_source_template_id_fkey" FOREIGN KEY ("source_template_id") REFERENCES "task_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
