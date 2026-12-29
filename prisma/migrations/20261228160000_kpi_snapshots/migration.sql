-- KPIs, phase 1: a table for the nightly KPI figures.
--
-- Additive only: one new table and its two enums. Nothing existing is changed.
-- "View KPIs" is given to no role, so only Admins (Super Admin) and Managers, who need no row, see the page. A Super Admin
-- can turn it on for other roles in Roles & Permissions.

CREATE TYPE "KpiSubjectType" AS ENUM ('PERSON', 'LEAD_TEAM', 'TEAM', 'PROJECT', 'CLUSTER', 'AGENCY');
CREATE TYPE "KpiPeriodType" AS ENUM ('WEEK', 'MONTH');

CREATE TABLE "kpi_snapshots" (
    "id" TEXT NOT NULL,
    "kpi" TEXT NOT NULL,
    "subject_type" "KpiSubjectType" NOT NULL,
    "subject_id" TEXT NOT NULL,
    "period_type" "KpiPeriodType" NOT NULL,
    "period_start" DATE NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "numerator" INTEGER NOT NULL,
    "denominator" INTEGER NOT NULL,
    "calculated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kpi_snapshots_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "kpi_snapshots_period_type_period_start_subject_type_subject_key" ON "kpi_snapshots"("period_type", "period_start", "subject_type", "subject_id", "kpi");
CREATE INDEX "kpi_snapshots_subject_id_idx" ON "kpi_snapshots"("subject_id");
