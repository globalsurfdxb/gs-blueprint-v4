import Link from "next/link";
import { AttentionTile, Avatar, Chip } from "@/components/dashboard-panels";
import { EmptyState, SectionCard } from "@/components/dashboard-ui";
import { BUG_PROGRESS_LABELS, SprintProgress } from "@/components/sprint-progress";
import { SEVERITY_LABELS } from "@/lib/bug";
import type { BugDashboardData } from "@/lib/bug-dashboard";

const TIMING_TONE: Record<string, string> = {
  ok: "text-green-700",
  warn: "text-amber-600",
  late: "text-gs-red",
  muted: "text-gs-gray",
};

/**
 * The Bugs part of a dashboard: how many bugs are in each state, the bug sprints with their progress
 * and due dates, and what is overdue. Rendered only when the viewer has a Bug-Tracking team in scope,
 * so every other dashboard is unchanged.
 */
export function BugDashboardSection({ data }: { data: BugDashboardData }) {
  if (!data.hasBugs) return null;

  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-heading text-base font-semibold tracking-tight">Bugs</h2>
        <Link href="/bugs" className="text-sm font-medium text-gs-red hover:underline">
          Open Bugs →
        </Link>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <AttentionTile icon="list" label="Open bugs" value={data.open} tone="neutral" href="/bugs?status=NEW" />
        <AttentionTile icon="timer" label="In progress" value={data.inProgress} tone="neutral" href="/bugs?status=IN_PROGRESS" />
        <AttentionTile icon="clock" label="Ready for retest" value={data.readyForRetest} tone="warn" href="/bugs?status=REVIEW" />
        <AttentionTile icon="revision" label="Reopened" value={data.reopened} tone="warn" href="/bugs?reopened=1" />
        <AttentionTile icon="alert" label="Critical / high" value={data.criticalHigh} tone="danger" href="/bugs" />
        <AttentionTile icon="flag" label="Overdue bugs" value={data.overdue} tone="danger" href="/bugs" />
      </div>

      <div className="mt-6 grid gap-6">
        <SectionCard title="Bug Sprints" href="/bugs?show=sprints" count={data.sprints.length}>
          {data.sprints.length === 0 ? (
            <EmptyState text="No bug sprints yet — create one from a project's Bugs tab." />
          ) : (
            <ul className="max-h-[26rem] divide-y divide-gs-gray/10 overflow-y-auto">
              {data.sprints.map((sp) => (
                <li key={sp.id}>
                  <Link
                    href={`/projects/${sp.projectId}?tab=bugs&bugSprint=${sp.id}`}
                    title="Open this bug sprint"
                    className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3 transition-colors hover:bg-gs-light/60"
                  >
                    <span className="min-w-0 flex-1 basis-48">
                      <span className="block text-[15px] font-semibold leading-snug">{sp.name}</span>
                      <span className="block text-xs text-gs-gray">
                        {sp.projectName} · {sp.clientName}
                      </span>
                    </span>
                    <span className="basis-36 text-xs">
                      <span className="block text-gs-gray">Due {sp.dueLabel}</span>
                      <span className={`block font-medium ${TIMING_TONE[sp.timingTone]}`}>{sp.timingLabel}</span>
                    </span>
                    <span className="w-16 text-xs tabular-nums text-gs-gray">
                      {sp.counts.total} {sp.counts.total === 1 ? "bug" : "bugs"}
                    </span>
                    <SprintProgress counts={sp.counts} labels={BUG_PROGRESS_LABELS} size="sm" className="w-full sm:w-56" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard title="Overdue Bugs" href="/bugs" count={data.overdueBugs.length}>
          {data.overdueBugs.length === 0 ? (
            <EmptyState text="No overdue bugs." />
          ) : (
            <ul className="divide-y divide-gs-gray/10">
              {data.overdueBugs.map((b) => (
                <li key={b.id} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-gs-light/50">
                  <Avatar name={b.assigneeName} />
                  <div className="min-w-0 flex-1">
                    <Link href={`/projects/${b.projectId}/tasks/${b.id}`} title={b.name} className="block truncate text-sm font-medium hover:underline">
                      {b.name}
                    </Link>
                    <p className="truncate text-xs text-gs-gray" title={`${b.projectName} · ${b.clientName}`}>
                      {b.assigneeName ?? <span className="font-medium text-gs-red">Not assigned</span>}
                      {` · ${b.projectName} · ${b.clientName}`}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="flex flex-wrap justify-end gap-1.5">
                      {b.severity && <Chip tone="neutral">{SEVERITY_LABELS[b.severity] ?? b.severity}</Chip>}
                      <Chip tone="danger">{`${b.daysLate} ${b.daysLate === 1 ? "day" : "days"} late`}</Chip>
                    </span>
                    <span className="text-xs text-gs-gray">{`Due ${b.dueLabel}`}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </section>
  );
}
