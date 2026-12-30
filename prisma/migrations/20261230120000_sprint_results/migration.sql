-- KPIs, phase 2: how each sprint stood when it ended, for the sprint completion KPI.
--
-- Additive only: one new table. Unfinished tasks are usually moved to the next sprint, so this can't be worked out later.

CREATE TABLE "sprint_results" (
    "sprint_id" TEXT NOT NULL,
    "pod_id" TEXT NOT NULL,
    "completed" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sprint_results_pkey" PRIMARY KEY ("sprint_id", "pod_id"),
    CONSTRAINT "sprint_results_sprint_id_fkey" FOREIGN KEY ("sprint_id") REFERENCES "sprints"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
