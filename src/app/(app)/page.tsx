import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getDashboardData, type DashboardData, type DashTask } from "@/lib/dashboard";
import { getLeadDashboardData, type LeadDashboardData } from "@/lib/lead-dashboard";
import { getSprintProgressData, type SprintProgressData } from "@/lib/sprint-dashboard";
import { canViewDashboard, hasPersonalTaskList, isAdmin, isLead, isSuperAdmin } from "@/lib/permissions";
import { formatDuration } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { statusLabel } from "@/lib/bug";
import { getBugDashboardData, type BugDashboardData } from "@/lib/bug-dashboard";
import { BugDashboardSection } from "@/components/bug-dashboard";
import {
  AllClearStrip,
  AttentionTile,
  Avatar,
  Chip,
  LegendItem,
  lateBadge,
  revisionBadge,
  Ring,
  TaskList,
  WorkloadBars,
} from "@/components/dashboard-panels";
import { DashboardHero, EmptyState, HeroPill, SectionCard } from "@/components/dashboard-ui";
import { TaskStatusChip } from "@/components/task-chips";
import { getUrgentRequestsForLead, getUrgentTasks, type UrgentTask } from "@/lib/urgent-tasks";
import { UrgentTaskTable } from "@/components/urgent-task-table";
import { getTeamProgress } from "@/lib/team-progress";
import { TeamProgressSection } from "@/components/team-progress";
import { getAgencyKpis } from "@/lib/kpi/view";
import { KpiSummarySection } from "@/components/kpi-summary";
import { getLocalDateString } from "@/lib/timezone";


// Two columns on wide screens; a card left alone on the last row takes the full width.
const PANELS = "mt-6 grid gap-6 xl:grid-cols-2 xl:[&>*:last-child:nth-child(odd)]:col-span-2";

const statusBadge = (t: DashTask) => <TaskStatusChip status={t.status} label={statusLabel(t.status, t.taskType)} />;

/** On track vs. not: a ring of all active projects, then cluster by cluster (Admin) or pod by pod (Cluster Head). */
function ProjectHealth({ data }: { data: DashboardData }) {
  const total = data.projectsOnTrack + data.projectsNotOnTrack;
  const rows = data.onTrack.filter((r) => r.onTrack + r.notOnTrack > 0);
  const quiet = data.onTrack.filter((r) => r.onTrack + r.notOnTrack === 0);
  // The Projects page with the same projects: all of them, or one row's.
  const href = (health: "on" | "off", row?: string) => {
    const q = new URLSearchParams({ health, ...data.onTrackFilter });
    if (row) q.set(data.onTrackGrouping === "cluster" ? "cluster" : "team", row);
    return `/projects?${q}`;
  };
  return (
    <SectionCard id="on-track" title="Project health">
      {total === 0 ? (
        <EmptyState text="No active projects in scope." />
      ) : (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-5 p-5">
          <Ring
            size={136}
            parts={[
              { key: "on", value: data.projectsOnTrack, color: "text-green-500", label: "On track", href: href("on") },
              { key: "off", value: data.projectsNotOnTrack, color: "text-gs-red", label: "Not on track", href: href("off") },
            ]}
          >
            <span className="font-heading text-2xl font-bold tracking-tight">{`${Math.round((data.projectsOnTrack / total) * 100)}%`}</span>
            <span className="text-xs text-gs-gray">on track</span>
          </Ring>
          <div className="min-w-0 flex-1 basis-56">
            <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-gs-gray">
              <LegendItem dot="bg-green-500" value={data.projectsOnTrack} label="On track" href={href("on")} />
              <LegendItem dot="bg-gs-red" value={data.projectsNotOnTrack} label="Not on track" href={href("off")} />
            </ul>
            <ul className="mt-4 flex flex-col gap-4">
              {rows.map((r) => (
                <li key={r.id}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="truncate font-medium">{r.label}</span>
                    <span className="shrink-0 text-xs text-gs-gray">{`${r.onTrack} of ${r.onTrack + r.notOnTrack} on track`}</span>
                  </div>
                  <div className="flex gap-0.5">
                    {([["on", r.onTrack, "On track", "bg-green-500"], ["off", r.notOnTrack, "Not on track", "bg-gs-red"]] as const).map(
                      ([health, n, label, color]) =>
                        n > 0 && (
                          <Link key={health} href={href(health, r.id)} title={`${label}: ${n}`} aria-label={`${r.label}, ${label.toLowerCase()}: ${n}`} className="group py-1.5" style={{ flex: n }}>
                            <span className={`block h-2 rounded-full transition group-hover:brightness-90 ${color}`} />
                          </Link>
                        ),
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {quiet.length > 0 && <p className="mt-4 text-xs text-gs-gray">{`No active projects: ${quiet.map((r) => r.label).join(", ")}`}</p>}
            {/* Pod rows overlap, so they can add up to more than the ring. */}
            {data.onTrackGrouping === "pod" && rows.reduce((n, r) => n + r.onTrack + r.notOnTrack, 0) > total && (
              <p className="mt-3 text-xs text-gs-gray">A project shared by several teams counts under each of them.</p>
            )}
          </div>
        </div>
      )}
    </SectionCard>
  );
}

/** Active and planned sprints (PRD 8.14): completion, and the shared 8.8 overdue and stuck flags. */
function SprintPanel({ sprints }: { sprints: SprintProgressData["sprints"] }) {
  return (
    <SectionCard title="Sprint Progress" href="/sprints">
      <ul className="divide-y divide-gs-gray/10">
        {sprints.map((s) => (
          <li key={s.id} className="px-5 py-4 transition-colors hover:bg-gs-light/50">
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1 basis-48">
                <Link href={`/projects/${s.projectId}?tab=sprints&sprint=${s.id}`} className="block truncate text-sm font-medium hover:underline">
                  {s.name}
                </Link>
                <p className="truncate text-xs text-gs-gray">{`${s.projectName} · ${s.clientName}`}</p>
              </div>
              <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                {s.overdue > 0 && <Chip tone="danger">{`${s.overdue} overdue`}</Chip>}
                {s.stuck > 0 && <Chip tone="warn">{`${s.stuck} stuck`}</Chip>}
                <Chip tone={s.status === "ACTIVE" ? "ok" : "neutral"}>{s.status === "ACTIVE" ? "Active" : "Planned"}</Chip>
              </div>
            </div>
            <Link
              href={`/projects/${s.projectId}?tab=sprints&sprint=${s.id}`}
              aria-label={`${s.name}: ${s.completedTasks} of ${s.totalTasks} done`}
              className="mt-1.5 flex items-center gap-3 rounded-lg py-1.5"
            >
              <div aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-gs-gray/15">
                <div className="h-full rounded-full bg-green-500" style={{ width: `${s.completionPct}%` }} />
              </div>
              <span className="whitespace-nowrap text-xs text-gs-gray">
                <span className="mr-1.5 text-sm font-semibold text-gs-black">{`${s.completionPct}%`}</span>
                {`${s.completedTasks} of ${s.totalTasks} done`}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

function SprintWorkload({ workload }: { workload: SprintProgressData["workload"] }) {
  return (
    <SectionCard title="Active sprint workload">
      <WorkloadBars
        emptyText="No one has active-sprint work in scope."
        people={workload.map((m) => {
          const logged = m.loggedSeconds > 0 ? `${formatDuration(m.loggedSeconds)} logged` : "No time logged";
          return { id: m.userId, name: m.name, open: m.openTasks, note: logged, idleNote: logged, href: `/search?assignedToId=${m.userId}&sprint=active&status=OPEN&level=main` };
        })}
      />
    </SectionCard>
  );
}

/** Open urgent tasks in the viewer's scope. For the Social Media Cluster Head: the same list (and count) as the
 * sidebar's Urgent item and the Urgent page (see canSeeUrgentTasks). For the respective Team Leads (forLead): the
 * urgent requests she raised that concern their teams (see getUrgentRequestsForLead) — they have no Urgent page, so
 * the title isn't a link. Null = not theirs to see. With none open, the all-clear line says so instead. */
function UrgentSection({ tasks, forLead = false }: { tasks: UrgentTask[] | null; forLead?: boolean }) {
  if (!tasks || tasks.length === 0) return null;
  return (
    <SectionCard id="urgent-tasks" title="Urgent Tasks" href={forLead ? undefined : "/urgent"} count={tasks.length} className="mt-6">
      <UrgentTaskTable tasks={tasks} emptyText="" />
    </SectionCard>
  );
}

/** What the sections shared by both dashboards have nothing to show for, worded for the all-clear line. */
const sharedClear = (urgentTasks: UrgentTask[] | null, sprints: SprintProgressData) => [
  ...(urgentTasks?.length === 0 ? ["No urgent tasks"] : []),
  ...(sprints.inScope && sprints.sprints.length === 0 ? ["No active or planned sprints"] : []),
];

function LeadDashboard({
  data,
  urgentTasks,
  sprintProgress,
  bugData,
  user,
}: {
  data: LeadDashboardData;
  urgentTasks: UrgentTask[] | null;
  sprintProgress: SprintProgressData;
  bugData: BugDashboardData;
  user: { name: string; location: string };
}) {
  if (!data.hasGroups) {
    return (
      <div className="page-md">
        <PageHeader
          title="My Team"
        />
        <p className="mt-6 text-sm text-gs-gray">
          You don&apos;t lead a Task Group on any project yet — once you&apos;re attached as a discipline Lead,
          your team&apos;s work rolls up here.
        </p>
      </div>
    );
  }

  const overdueN = data.overdueTasks.length;
  const urgentN = urgentTasks?.length ?? 0;
  const needsAction = urgentN + data.reviewCount + data.unassignedCount + overdueN + data.flaggedCount;

  return (
    <div>
      <DashboardHero
        location={user.location}
        name={user.name}
        scopeLabel="Across every group you lead"
        action={{ href: "/my-reviews", label: "Open My Reviews" }}
        pills={
          needsAction === 0 ? (
            <HeroPill tone="ok">All clear — nothing waiting on you</HeroPill>
          ) : (
            <>
              {urgentN > 0 && <HeroPill tone="danger" href="#urgent-tasks">{urgentN} urgent</HeroPill>}
              {data.reviewCount > 0 && <HeroPill tone="warn" href="/my-reviews">{data.reviewCount} awaiting your review</HeroPill>}
              {data.unassignedCount > 0 && <HeroPill tone="danger" href="/my-reviews?view=unassigned">{data.unassignedCount} unassigned</HeroPill>}
              {overdueN > 0 && (
                <HeroPill tone="danger" href="/my-reviews?view=overdue">
                  {overdueN} overdue {overdueN === 1 ? "task" : "tasks"}
                </HeroPill>
              )}
              {data.flaggedCount > 0 && <HeroPill tone="warn" href="/my-reviews?view=flagged">{data.flaggedCount} revision-flagged</HeroPill>}
            </>
          )
        }
      />

      {/* The "what needs me" glance. Each tile opens the matching filtered list in My Reviews. */}
      <section aria-label="Needs attention" className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <AttentionTile icon="clock" label="Awaiting my review" value={data.reviewCount} tone="warn" href="/my-reviews" />
        <AttentionTile icon="list" label="Unassigned" value={data.unassignedCount} tone="danger" href="/my-reviews?view=unassigned" />
        <AttentionTile icon="alert" label="Overdue" value={overdueN} tone="danger" href="/my-reviews?view=overdue" />
        <AttentionTile icon="revision" label="Revision-flagged" value={data.flaggedCount} tone="danger" href="/my-reviews?view=flagged" />
      </section>

      <UrgentSection tasks={urgentTasks} forLead />

      <div className={PANELS}>
        <SectionCard title="Team Workload">
          <WorkloadBars
            emptyText="No team members found for your pod."
            people={data.team.map((m) => ({
              id: m.id,
              name: m.name,
              open: m.open,
              href: `/my-reviews?view=open&assignee=${m.id}`,
              note: (
                <>
                  {m.inProgress > 0 && `${m.inProgress} in progress`}
                  {m.inProgress > 0 && m.overdue > 0 && " · "}
                  {m.overdue > 0 && <span className="font-semibold text-gs-red">{`${m.overdue} overdue`}</span>}
                </>
              ),
            }))}
          />
        </SectionCard>
        {sprintProgress.sprints.length > 0 && <SprintPanel sprints={sprintProgress.sprints} />}
        {sprintProgress.workload.length > 0 && <SprintWorkload workload={sprintProgress.workload} />}
        {overdueN > 0 && (
          <SectionCard title="Overdue Tasks" href="/my-reviews?view=overdue" count={overdueN}>
            <TaskList tasks={data.overdueTasks} badge={lateBadge} />
          </SectionCard>
        )}
        {data.revisionTasks.length > 0 && (
          <SectionCard title="Tasks With Revisions" href="/my-reviews?view=flagged" count={data.revisionTasks.length}>
            <TaskList tasks={data.revisionTasks} badge={revisionBadge} />
          </SectionCard>
        )}
        {data.bottlenecks.length > 0 && (
          <SectionCard title="Stuck for 3+ days" count={data.bottlenecks.length}>
            <TaskList tasks={data.bottlenecks} badge={statusBadge} />
          </SectionCard>
        )}
      </div>

      <BugDashboardSection data={bugData} />

      <AllClearStrip
        items={[
          ...sharedClear(urgentTasks, sprintProgress),
          ...(overdueN === 0 ? ["Nothing overdue"] : []),
          ...(data.revisionTasks.length === 0 ? ["No tasks in revision"] : []),
          ...(data.bottlenecks.length === 0 ? ["Nothing stuck in progress or review"] : []),
        ]}
      />
    </div>
  );
}

export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  // Admin + Cluster Head get the oversight dashboard (PRD 8.8); a Lead gets their own
  // "My Team" roll-up; everyone else lands on their own task list, their real home.
  if (!canViewDashboard(user)) {
    if (isLead(user)) {
      const [leadData, urgentTasks, sprintProgress, bugData] = await Promise.all([
        getLeadDashboardData(user),
        // The Social Media Cluster Head's urgent requests that concern this Lead's teams (Content, Design, Social Media).
        getUrgentRequestsForLead(user),
        getSprintProgressData(user),
        getBugDashboardData(user),
      ]);
      return (
        <LeadDashboard data={leadData} urgentTasks={urgentTasks} sprintProgress={sprintProgress} bugData={bugData} user={user} />
      );
    }
    // A view-only Dependency Tracker (PRD 8.13) has no task list of their own — their home is
    // the dependency queue. Only redirect there if they actually hold a designation.
    const trackerCount = await prisma.project.count({ where: { dependencyTrackerId: user.id, archivedAt: null } });
    // An Account Manager (cluster-scoped Account/Client Services) has no personal task list — their
    // home is the project list.
    redirect(trackerCount > 0 ? "/dependencies" : hasPersonalTaskList(user) ? "/my-tasks" : "/projects");
  }

  const [data, urgentTasks, sprintProgress, bugData, teamProgress, kpis] = await Promise.all([
    getDashboardData(user),
    // A Lead who was also given the Dashboard lands here: they keep their urgent-requests card.
    isLead(user) ? getUrgentRequestsForLead(user) : getUrgentTasks(user),
    getSprintProgressData(user),
    getBugDashboardData(user),
    getTeamProgress(user),
    // Managers only: a Super Admin opens the KPIs from the sidebar.
    isAdmin(user) && !isSuperAdmin(user) ? getAgencyKpis() : null,
  ]);

  const overdueN = data.overdueTasks.length;
  const dueTodayN = data.dueTodayTasks.length;
  const urgentN = urgentTasks?.length ?? 0;
  // Team Progress already breaks overdue tasks down by team, so whoever sees it gets the report instead of a second list.
  const overdueHref = teamProgress ? "/reports/overdue" : "#overdue-tasks";
  // Search covers the same tasks as the dashboard for a Super Admin or Manager; a cluster's two scopes differ slightly.
  const allTasks = (status: string) => (isAdmin(user) ? `/search?status=${status}&level=main` : undefined);
  const allClear = urgentN === 0 && overdueN === 0 && dueTodayN === 0;

  return (
    <div>
      <DashboardHero
        location={user.location}
        name={user.name}
        scopeLabel={data.scopeLabel}
        action={{ href: "/projects", label: "View projects" }}
        stats={[
          { icon: "list", label: "Active tasks", value: data.activeCount, href: allTasks("OPEN") },
          { icon: "check", label: "Completed tasks", value: data.completedCount, href: allTasks("COMPLETED") },
          { icon: "calendar", label: "Due today", value: dueTodayN, href: dueTodayN > 0 ? "#due-today" : undefined },
          { icon: "timer", label: "Running timers", value: data.runningTimers.length, href: data.runningTimers.length > 0 ? "#running-timers" : "/reports/time-logs" },
        ]}
        pills={
          allClear ? (
            <HeroPill tone="ok">All clear — nothing urgent, overdue or due today</HeroPill>
          ) : (
            <>
              {urgentN > 0 && (
                <HeroPill tone="danger" href="#urgent-tasks">
                  {urgentN} urgent
                </HeroPill>
              )}
              {overdueN > 0 && (
                <HeroPill tone="danger" href={overdueHref}>
                  {overdueN} overdue {overdueN === 1 ? "task" : "tasks"}
                </HeroPill>
              )}
              {dueTodayN > 0 && (
                <HeroPill tone="warn" href="#due-today">
                  {dueTodayN} due today
                </HeroPill>
              )}
            </>
          )
        }
      />

      {/* The "what needs attention" summary a Cluster Head or Admin pulls up between meetings (PRD 8.8, 9.4). */}
      <section aria-label="Needs attention" className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <AttentionTile icon="alert" label="Overdue tasks" value={overdueN} tone="danger" href={overdueHref} />
        <AttentionTile icon="flag" label="Projects not on track" value={data.projectsNotOnTrack} tone="danger" href="#on-track" />
        <AttentionTile icon="revision" label="Tasks with revisions" value={data.revisionTasks.length} tone="warn" href="#revision-tasks" />
        <AttentionTile icon="clock" label="Projects near max hours" value={data.hoursRisk.length} tone="warn" href="#hours-risk" />
        <AttentionTile icon="hourglass" label="Stuck for 3+ days" value={data.bottlenecks.length} tone="warn" href="#bottlenecks" />
      </section>

      <UrgentSection tasks={urgentTasks} forLead={isLead(user)} />

      <KpiSummarySection data={kpis} today={getLocalDateString(user.location, new Date())} />

      <TeamProgressSection data={teamProgress} />

      <div className={PANELS}>
        <ProjectHealth data={data} />
        {sprintProgress.sprints.length > 0 && <SprintPanel sprints={sprintProgress.sprints} />}
        {sprintProgress.workload.length > 0 && <SprintWorkload workload={sprintProgress.workload} />}
        {dueTodayN > 0 && (
          <SectionCard id="due-today" title="Due Today" count={dueTodayN}>
            <TaskList tasks={data.dueTodayTasks} badge={statusBadge} />
          </SectionCard>
        )}
        {data.runningTimers.length > 0 && (
          <SectionCard id="running-timers" title="Running Timers" href="/reports/time-logs">
            <ul className="divide-y divide-gs-gray/10">
              {data.runningTimers.map((r) => (
                <li key={`${r.taskId}-${r.userName}`} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-gs-light/50">
                  <Avatar name={r.userName} />
                  <div className="min-w-0 flex-1">
                    <Link href={`/projects/${r.projectId}/tasks/${r.taskId}`} title={r.taskName} className="block truncate text-sm font-medium hover:underline">
                      {r.taskName}
                    </Link>
                    <p className="truncate text-xs text-gs-gray">{r.userName}</p>
                  </div>
                  <Chip tone="ok">Running</Chip>
                </li>
              ))}
            </ul>
          </SectionCard>
        )}
        {!teamProgress && overdueN > 0 && (
          <SectionCard id="overdue-tasks" title="Overdue Tasks" href="/reports/overdue" count={overdueN}>
            <TaskList tasks={data.overdueTasks} badge={lateBadge} />
          </SectionCard>
        )}
        {data.revisionTasks.length > 0 && (
          <SectionCard id="revision-tasks" title="Tasks With Revisions" count={data.revisionTasks.length}>
            <TaskList tasks={data.revisionTasks} badge={revisionBadge} />
          </SectionCard>
        )}
        {data.hoursRisk.length > 0 && (
          <SectionCard id="hours-risk" title="Projects near or over max hours" count={data.hoursRisk.length}>
            <ul className="divide-y divide-gs-gray/10">
              {data.hoursRisk.map((p) => (
                <li key={p.projectId} className="px-5 py-3 transition-colors hover:bg-gs-light/50">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/projects/${p.projectId}`} title={p.name} className="block truncate text-sm font-medium hover:underline">
                        {p.name}
                      </Link>
                      <p className="truncate text-xs text-gs-gray">{p.clientName}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <Chip tone={p.pct > 1 ? "danger" : "warn"}>{`${Math.round(p.pct * 100)}% used`}</Chip>
                      <p className="mt-1 text-xs text-gs-gray">
                        {`${formatDuration(Math.round(p.loggedHours * 3600))} of ${p.maxHours}h${p.allocationType === "MONTHLY" ? " this month" : ""}`}
                      </p>
                    </div>
                  </div>
                  <Link href={`/projects/${p.projectId}`} tabIndex={-1} aria-hidden className={`mt-2 block outline-none h-2 overflow-hidden rounded-full ${p.pct > 1 ? "bg-gs-red/15" : "bg-amber-500/20"}`}>
                    <div className={`h-full rounded-full ${p.pct > 1 ? "bg-gs-red" : "bg-amber-500"}`} style={{ width: `${Math.min(100, p.pct * 100)}%` }} />
                  </Link>
                </li>
              ))}
            </ul>
          </SectionCard>
        )}
        {data.bottlenecks.length > 0 && (
          <SectionCard id="bottlenecks" title="Stuck for 3+ days" count={data.bottlenecks.length}>
            <TaskList tasks={data.bottlenecks} badge={statusBadge} />
          </SectionCard>
        )}
      </div>

      <BugDashboardSection data={bugData} />

      <AllClearStrip
        items={[
          ...sharedClear(urgentTasks, sprintProgress),
          ...(!teamProgress && overdueN === 0 ? ["Nothing overdue"] : []),
          ...(data.revisionTasks.length === 0 ? ["No tasks in revision"] : []),
          ...(data.hoursRisk.length === 0 ? ["No projects near their max hours"] : []),
          ...(data.bottlenecks.length === 0 ? ["Nothing stuck in progress or review"] : []),
        ]}
      />
    </div>
  );
}
