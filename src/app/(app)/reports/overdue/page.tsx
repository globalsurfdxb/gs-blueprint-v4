import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { canViewReports } from "@/lib/permissions";
import { getOverdueReport, getReportScope, type OverdueCluster, type OverdueRow } from "@/lib/reports";
import { PageHeader } from "@/components/page-header";
import { Kpi, KpiStrip, ReportBreadcrumb } from "@/components/report-kpi";

// Each cluster card can be narrowed to one pod (its own "pod.<clusterId>" URL parameter), so Marketing & Strategy can
// be read pod by pod while the other clusters stay as they are. The tabs list the pods found in that cluster's overdue
// tasks, with counts; "No team" collects tasks outside any team.
//
// "?team=<podId>" (the dashboard's Team Progress links) opens the report on one team: its tab is selected in every cluster
// where it has overdue tasks, and the other clusters are hidden, so the total is that team's. Picking a tab, or "Show all
// teams", goes back to the per-cluster filters.

const NO_POD = "none";
const podKey = (clusterId: string) => `pod.${clusterId}`;
const podOf = (t: OverdueRow) => t.podId ?? NO_POD;

type PodTab = { value: string; label: string; count: number };

function podTabs(c: OverdueCluster): PodTab[] {
  const tabs = new Map<string, PodTab>();
  for (const t of c.tasks) {
    const value = podOf(t);
    const tab = tabs.get(value) ?? { value, label: t.podName ?? "No team", count: 0 };
    tab.count++;
    tabs.set(value, tab);
  }
  return Array.from(tabs.values()).sort((a, b) =>
    a.value === NO_POD ? 1 : b.value === NO_POD ? -1 : a.label.localeCompare(b.label),
  );
}

export default async function OverdueReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!canViewReports(user)) redirect("/");

  const sp = await searchParams;
  const { label } = getReportScope(user);
  const report = await getOverdueReport(user);

  // The one team the report was opened on (ignored if it has nothing overdue in scope).
  const teamTask =
    typeof sp.team === "string" ? report.flatMap((c) => c.tasks).find((t) => podOf(t) === sp.team) : undefined;
  const team = teamTask ? { value: podOf(teamTask), label: teamTask.podName ?? "No team" } : null;

  // The pod chosen for each cluster (ignored if that cluster has no overdue task in it), and the rows left to show.
  const clusters = report
    .filter((c) => !team || c.tasks.some((t) => podOf(t) === team.value))
    .map((c) => {
      const tabs = podTabs(c);
      const raw = team ? team.value : sp[podKey(c.clusterId)];
      const pod = typeof raw === "string" && tabs.some((t) => t.value === raw) ? raw : null;
      return { ...c, tabs, pod, shown: pod ? c.tasks.filter((t) => podOf(t) === pod) : c.tasks };
    });
  // A tab's link: this cluster's pod set (or cleared), every other cluster's choice kept.
  const tabHref = (clusterId: string, pod: string | null) => {
    const q = new URLSearchParams();
    for (const c of clusters) {
      const value = c.clusterId === clusterId ? pod : c.pod;
      if (value) q.set(podKey(c.clusterId), value);
    }
    const qs = q.toString();
    return qs ? `/reports/overdue?${qs}` : "/reports/overdue";
  };
  const filtered = clusters.some((c) => c.pod);

  const totalOverdue = clusters.reduce((s, c) => s + c.shown.length, 0);
  const allTasks = clusters.flatMap((c) => c.shown);
  const unassigned = allTasks.filter((t) => !t.assigneeName).length;
  const worst = allTasks.reduce((m, t) => Math.max(m, t.daysLate), 0);
  const over7 = allTasks.filter((t) => t.daysLate > 7).length;

  return (
    <div>
      <ReportBreadcrumb current="Overdue Tasks" />
      <PageHeader
        title="Overdue Tasks"
        description="Every task past its due date, grouped by cluster. Pick a pod inside a cluster to see just its tasks."
        actions={
          <span className="rounded-full bg-white px-3 py-1.5 text-xs font-medium text-gs-gray shadow-sm ring-1 ring-gs-gray/15">
            {label}
          </span>
        }
      />

      <KpiStrip>
        <Kpi
          label="Overdue tasks"
          value={totalOverdue}
          tone={totalOverdue > 0 ? "danger" : "default"}
          hint={filtered ? "For the pods selected below" : `${clusters.length} ${clusters.length === 1 ? "cluster" : "clusters"} affected`}
        />
        <Kpi label="More than 7 days late" value={over7} tone={over7 > 0 ? "danger" : "default"} />
        <Kpi label="Not assigned" value={unassigned} tone={unassigned > 0 ? "warn" : "default"} hint="Nobody owns these yet" />
        <Kpi label="Longest overdue" value={worst > 0 ? `${worst} day${worst === 1 ? "" : "s"}` : "—"} tone={worst > 7 ? "danger" : "default"} />
      </KpiStrip>

      {clusters.length === 0 && (
        <p className="mt-6 flex items-center gap-2 rounded-xl border border-gs-gray/10 bg-white px-5 py-6 text-sm text-gs-gray shadow-sm">
          <span aria-hidden className="text-green-600">✓</span> Nothing overdue in scope.
        </p>
      )}

      {team && (
        <p className="mt-6 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gs-gray">
          <span>
            {team.value === NO_POD ? "Showing only tasks with " : "Showing only "}
            <span className="font-medium text-gs-black">{team.value === NO_POD ? "no team" : team.label}</span>
          </span>
          <Link href="/reports/overdue" className="font-medium text-gs-red hover:underline">
            Show all teams
          </Link>
        </p>
      )}

      <div className="mt-6 flex flex-col gap-6">
        {clusters.map((c) => (
          <section key={c.clusterId}>
            <div className="overflow-hidden rounded-xl border border-gs-gray/10 bg-white shadow-sm">
              <h2 className="flex items-center gap-2.5 border-b border-gs-gray/10 px-5 py-3.5 font-heading text-base font-semibold tracking-tight">
                {c.clusterName}
                <span className="rounded-full bg-gs-red/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-gs-red">{c.shown.length}</span>
                {c.pod && (
                  <span className="text-sm font-normal text-gs-gray">
                    of {c.tasks.length} · {c.tabs.find((t) => t.value === c.pod)?.label}
                  </span>
                )}
              </h2>
              <nav aria-label={`Filter ${c.clusterName} by pod`} className="flex flex-wrap items-center gap-1.5 border-b border-gs-gray/10 bg-gs-light/40 px-5 py-2.5">
                <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Pod</span>
                {[{ value: null as string | null, label: "All pods", count: c.tasks.length }, ...c.tabs].map((tab) => {
                  const active = c.pod === tab.value;
                  return (
                    <Link
                      key={tab.value ?? "all"}
                      href={tabHref(c.clusterId, tab.value)}
                      scroll={false}
                      aria-current={active ? "true" : undefined}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                        active
                          ? "border-gs-red bg-gs-red text-white"
                          : "border-gs-gray/20 bg-white text-gs-black/80 hover:border-gs-gray/40 hover:text-gs-black"
                      }`}
                    >
                      {tab.label}
                      <span className={`tabular-nums ${active ? "text-white/80" : "text-gs-gray"}`}>{tab.count}</span>
                    </Link>
                  );
                })}
              </nav>
              <div className="table-scroll">
                <table className="w-full min-w-[680px] text-sm">
                  <thead className="border-b border-gs-gray/10 bg-gs-light/60 text-left text-[11px] font-semibold uppercase tracking-wider text-gs-gray">
                    <tr>
                      <th className="whitespace-nowrap px-5 py-2.5">Task</th>
                      <th className="whitespace-nowrap px-4 py-2">Project</th>
                      <th className="whitespace-nowrap px-4 py-2">Pod</th>
                      <th className="whitespace-nowrap px-4 py-2">Assignee</th>
                      <th className="whitespace-nowrap px-4 py-2">Due Date</th>
                      <th className="whitespace-nowrap px-4 py-2">Days Late</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.shown.map((t) => (
                      <tr key={t.id} className="border-t border-gs-gray/10">
                        <td className="px-5 py-3">
                          <Link href={`/projects/${t.projectId}/tasks/${t.id}`} className="font-medium hover:text-gs-red hover:underline">
                            {t.name}
                          </Link>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2">
                          <span className="block text-gs-black/80">{t.projectName}</span>
                          <span className="block text-xs text-gs-gray">{t.clientName}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-gs-gray">{t.podName ?? "No team"}</td>
                        <td className="whitespace-nowrap px-4 py-2">
                          {t.assigneeName ? (
                            <span className="text-gs-gray">{t.assigneeName}</span>
                          ) : (
                            <span className="font-medium text-gs-red">Not Assigned</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-gs-gray">{t.dueDate}</td>
                        <td className="whitespace-nowrap px-4 py-2">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
                              t.daysLate > 7 ? "bg-gs-red text-white" : "bg-gs-red/10 text-gs-red"
                            }`}
                          >
                            {t.daysLate} day{t.daysLate === 1 ? "" : "s"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
