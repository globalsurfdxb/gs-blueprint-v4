-- Co-Leads: a project's team can have more Leads beside its named Lead (e.g. Sneha leads a project's Social Media
-- team and Neha co-leads it), added from the project page.
--
-- Additive only: one new, empty table. Nobody's access changes when this is applied; it only takes effect once
-- someone adds a co-Lead to a team.

-- CreateTable
CREATE TABLE "task_group_co_leads" (
    "id" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "added_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_group_co_leads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_group_co_leads_user_id_idx" ON "task_group_co_leads"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "task_group_co_leads_group_id_user_id_key" ON "task_group_co_leads"("group_id", "user_id");

-- AddForeignKey
ALTER TABLE "task_group_co_leads" ADD CONSTRAINT "task_group_co_leads_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "task_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_group_co_leads" ADD CONSTRAINT "task_group_co_leads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_group_co_leads" ADD CONSTRAINT "task_group_co_leads_added_by_id_fkey" FOREIGN KEY ("added_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
