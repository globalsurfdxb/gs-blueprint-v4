-- Co-Lead links: one Lead co-leads every team another Lead leads, on every project, now and later (e.g. Neha co-leads
-- with Sneha), set once in Users & Roles. Builds on 20261219120000_task_group_co_leads (per-project co-Leads).
--
-- Additive only: one new, empty table. Nobody's access changes when this is applied; it only takes effect once an
-- Admin links a co-Lead to a Lead.

-- CreateTable
CREATE TABLE "lead_co_lead_links" (
    "id" TEXT NOT NULL,
    "lead_user_id" TEXT NOT NULL,
    "co_lead_user_id" TEXT NOT NULL,
    "added_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_co_lead_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "lead_co_lead_links_co_lead_user_id_idx" ON "lead_co_lead_links"("co_lead_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "lead_co_lead_links_lead_user_id_co_lead_user_id_key" ON "lead_co_lead_links"("lead_user_id", "co_lead_user_id");

-- AddForeignKey
ALTER TABLE "lead_co_lead_links" ADD CONSTRAINT "lead_co_lead_links_lead_user_id_fkey" FOREIGN KEY ("lead_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_co_lead_links" ADD CONSTRAINT "lead_co_lead_links_co_lead_user_id_fkey" FOREIGN KEY ("co_lead_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_co_lead_links" ADD CONSTRAINT "lead_co_lead_links_added_by_id_fkey" FOREIGN KEY ("added_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
