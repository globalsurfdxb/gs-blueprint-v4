import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { coveredBy, isLead, ledGroupsWhere, SOCIAL_MEDIA_POD_NAME, CONTENT_POD_NAME, DESIGN_POD_NAME } from "@/lib/permissions";
import { formatDate } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { leadOpenTasksWhere } from "@/lib/lead-dashboard";
import { addDays, daysOverdue, getLocalDateString } from "@/lib/timezone";
import { PageHeader } from "@/components/page-header";
import { AutoFilterForm } from "@/components/auto-filter-form";
import { TaskStatusChip } from "@/components/task-chips";
import { statusLabel } from "@/lib/bug";
import { Select } from "@/components/select";
import { TaskRow } from "@/components/task-row";
import { ProjectCardHeader } from "@/components/project-card-header";
import { KanbanBoard, TaskViews, type ViewTask } from "@/components/task-views";
import { TaskDrawerProvider } from "@/components/task-drawer";
import { BulkStatusProvider, RowSelect, SelectAll } from "./bulk-status";
import { CalendarApproveAllButton, CalendarApproveButton, CalendarRevisionButton, type CalendarStage } from "./calendar-approve";
import { ComingUpFromContent, loadComingUpFromContent } from "./coming-up-from-content";
import { WORKFLOW_LABEL, workflowOf } from "@/lib/calendar-workflow";

/** One calendar post = one key: a "Content + Design" post's two tasks share their Content task's id. */
function calendarPostKey(t: { id: string; pairedContentTaskId: string | null }) {
  return t.pairedContentTaskId ?? t.id;
}

// The lens the page is shown through. "action" is the original queue (submitted for review, or
// unassigned); the rest are the filtered lists the Lead dashboard's cards open (QA F-02), plus a
// Completed list so finished work doesn't vanish from a Lead's views (QA F-04).
const VIEWS = {
  action: "Needs my action",
  open: "All open tasks",
  unassigned: "Unassigned",
  overdue: "Overdue",
  flagged: "Revision-flagged (2+ revisions)",
  completed: "Completed (last 30 days)",
} as const;
type ViewKey = keyof typeof VIEWS;

const COMPLETED_WINDOW_DAYS = 30;
const FALLBACK_LOCATION = "DUBAI";

const taskInclude = {
  project: { include: { client: true } },
  assignedTo: true,
  parentTask: true,
  sprint: { select: { id: true, name: true, status: true } },
  bugSprint: { select: { id: true, name: true, dueDate: true } },
} as const;

export default async function MyReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string;
    q?: string;
    project?: string;
    assignee?: string;
    status?: string;
    priority?: string;
    type?: string;
    due?: string;
    revisions?: string;
  }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!isLead(user)) redirect("/");

  const sp = await searchParams;
  const viewParam = sp.view ?? "";
  const view: ViewKey = viewParam in VIEWS ? (viewParam as ViewKey) : "action";

  const now = new Date();

  // Cross-project queue for a Lead's own groups — the "beside My Tasks" counterpart to
  // their personal backlog, not scoped to one project the way the project detail page's
  // group card is. Two things land here: work submitted for review, and a cross-group
  // handoff that arrived unassigned — the receiving Lead has to route it (to themselves or
  // a Contributor) before anyone can act on it, and today that's only ever surfaced by a
  // one-time notification. A missed notification left it invisible until someone happened
  // to open the project's Task Groups view, so it belongs in this queue too.
  // Also the standard tasks this person assigned to someone else (e.g. the Social Media Lead's task to the Content Lead):
  // they review those too, wherever the assignee's group sits. A co-Lead reviews the ones their Lead assigned as well.
  const baseWhere = {
    OR: [
      { group: ledGroupsWhere(user) },
      // The Social Media Lead also reviews the Content / Design teams' standard tasks on her projects (only those
      // submitted for review; the rest of those teams' work is theirs to route).
      {
        status: "REVIEW" as const,
        taskType: { not: "BUG" as const },
        group: { pod: { name: { in: [CONTENT_POD_NAME, DESIGN_POD_NAME] } } },
        project: { taskGroups: { some: { ...ledGroupsWhere(user), pod: { name: SOCIAL_MEDIA_POD_NAME } } } },
      },
      ...coveredBy(user, "createdById").map((by) => ({
        ...by,
        assignedToId: { notIn: [...new Set([user.id, by.createdById])] },
        taskType: { not: "BUG" as const },
        publishDate: null,
        contentTypeId: null,
      })),
    ],
    project: { status: { not: "COMPLETED" as const }, archivedAt: null },
  };
  const loadTasks = (where: object, orderBy: object) =>
    prisma.task.findMany({ where: { AND: [baseWhere, where] }, include: taskInclude, orderBy });

  let tasks: Awaited<ReturnType<typeof loadTasks>>;
  if (view === "action") {
    tasks = await loadTasks(
      { OR: [{ status: "REVIEW" }, { assignedToId: null, status: { not: "COMPLETED" } }] },
      { dueDate: "asc" },
    );
  } else if (view === "open") {
    // Exactly the tasks behind the dashboard's Team Workload bars, which open this view for one person.
    tasks = await prisma.task.findMany({ where: await leadOpenTasksWhere(user), include: taskInclude, orderBy: { dueDate: "asc" } });
  } else if (view === "completed") {
    const since = new Date(now.getTime() - COMPLETED_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    tasks = await loadTasks(
      { parentTaskId: null, status: "COMPLETED", completedAt: { gte: since } },
      { completedAt: "desc" },
    );
  } else {
    // Same population and the same tests as the dashboard cards (top-level, still-open tasks),
    // so the number on a card always equals the rows it opens.
    const open = await loadTasks({ parentTaskId: null, status: { not: "COMPLETED" } }, { dueDate: "asc" });
    tasks = open.filter((t) => {
      if (view === "unassigned") return t.assignedToId === null;
      if (view === "flagged") return t.revisionCount >= 2;
      const late = daysOverdue(t.dueDate, t.assignedTo?.location ?? FALLBACK_LOCATION, now);
      return t.status !== "ON_HOLD" && late !== null && late > 0;
    });
  }

  // A Lead an Admin has restricted to their own tasks never sees teammates' work here either.
  if (user.restrictToOwnTasks) {
    tasks = tasks.filter((t) => t.assignedToId === user.id || t.createdById === user.id);
  }

  // ---- Filter bar: search, project, assignee, status, priority, type, due, revisions. Layered on
  // top of the "Show" view above; options come from what the view returned, so every choice has
  // at least one row behind it. ----
  const viewTasks = tasks;
  const projectOptions = Array.from(
    new Map(viewTasks.map((t) => [t.projectId, { name: t.project.name, client: t.project.client.name }])).entries(),
  ).sort((a, b) => a[1].name.localeCompare(b[1].name) || a[1].client.localeCompare(b[1].client));
  const assigneeOptions = Array.from(
    new Map(viewTasks.filter((t) => t.assignedTo).map((t) => [t.assignedToId as string, t.assignedTo!.name])).entries(),
  ).sort((a, b) => a[1].localeCompare(b[1]));
  const hasUnassigned = viewTasks.some((t) => t.assignedToId === null);
  const hasBugs = viewTasks.some((t) => t.taskType === "BUG");
  const STATUS_FILTERS = ["NEW", "IN_PROGRESS", "REVIEW", "ON_HOLD", "COMPLETED"] as const;
  const PRIORITY_FILTERS = ["URGENT", "HIGH", "MEDIUM", "LOW"] as const;

  const fQ = (sp.q ?? "").trim();
  const fProject = projectOptions.some(([id]) => id === sp.project) ? (sp.project as string) : "";
  const fAssignee =
    sp.assignee === "none" && hasUnassigned
      ? "none"
      : assigneeOptions.some(([id]) => id === sp.assignee)
        ? (sp.assignee as string)
        : "";
  const fStatus = (STATUS_FILTERS as readonly string[]).includes(sp.status ?? "") ? (sp.status as string) : "";
  const fPriority = (PRIORITY_FILTERS as readonly string[]).includes(sp.priority ?? "") ? (sp.priority as string) : "";
  const fType = hasBugs && (sp.type === "BUG" || sp.type === "STANDARD") ? sp.type : "";
  const fDue = ["overdue", "today", "week"].includes(sp.due ?? "") ? (sp.due as string) : "";
  const fRevisions = ["1", "2"].includes(sp.revisions ?? "") ? Number(sp.revisions) : 0;
  const anyFilter = !!(fQ || fProject || fAssignee || fStatus || fPriority || fType || fDue || fRevisions || view !== "action");
  const needle = fQ.toLowerCase();

  const todayStr = getLocalDateString(user.location, now);
  const weekEndStr = addDays(todayStr, 6);

  tasks = viewTasks.filter((t) => {
    if (fProject && t.projectId !== fProject) return false;
    if (fAssignee === "none" ? t.assignedToId !== null : fAssignee && t.assignedToId !== fAssignee) return false;
    if (fStatus && t.status !== fStatus) return false;
    if (fPriority && t.priority !== fPriority) return false;
    if (fType && t.taskType !== fType) return false;
    if (fRevisions && t.revisionCount < fRevisions) return false;
    if (fDue) {
      if (t.status === "COMPLETED") return false;
      const d = t.dueDate.toISOString().slice(0, 10);
      if (fDue === "overdue") {
        const late = daysOverdue(t.dueDate, t.assignedTo?.location ?? FALLBACK_LOCATION, now);
        if (t.status === "ON_HOLD" || late === null || late <= 0) return false;
      } else if (fDue === "today") {
        if (d !== todayStr) return false;
      } else if (d < todayStr || d > weekEndStr) {
        return false;
      }
    }
    if (
      needle &&
      !t.name.toLowerCase().includes(needle) &&
      !t.project.name.toLowerCase().includes(needle) &&
      !(t.assignedTo?.name ?? "").toLowerCase().includes(needle)
    ) {
      return false;
    }
    return true;
  });

  const groups = new Map<string, { project: (typeof tasks)[number]["project"]; tasks: typeof tasks }>();
  for (const t of tasks) {
    const existing = groups.get(t.projectId);
    if (existing) {
      existing.tasks.push(t);
    } else {
      groups.set(t.projectId, { project: t.project, tasks: [t] });
    }
  }

  // Content Calendar approval checkpoints (see approveCalendarHandoffToDesign /
  // approveCalendarFinalDelivery): these sit in Completed, not Review, and in a group this
  // user doesn't lead (Content or Design), so the query above never surfaces them — but
  // they're still an action waiting on this project's own Social Media Lead, so they
  // belong in the same "waiting on you" queue.
  const socialMediaGroups = await prisma.taskGroup.findMany({
    where: {
      ...ledGroupsWhere(user),
      pod: { name: SOCIAL_MEDIA_POD_NAME },
      project: { status: { not: "COMPLETED" }, archivedAt: null },
    },
    select: { projectId: true },
  });
  const calendarProjectIds = socialMediaGroups.map((g) => g.projectId);

  let calendarPending: ((typeof tasks)[number] & { calendarStage: CalendarStage })[] = [];
  // Approval checkpoints belong to the action queue only, not the filtered lists.
  if (view === "action" && !user.restrictToOwnTasks && calendarProjectIds.length > 0) {
    const contentCandidates = await prisma.task.findMany({
      where: {
        projectId: { in: calendarProjectIds },
        status: "COMPLETED",
        publishDate: { not: null },
        contentTypeId: { not: null },
        isUrgent: false, // urgent tasks don't go through the Content → Design approval chain
        calendarApprovedAt: null, // the Content half of a "Content + Design" post, once approved, is done
        group: { pod: { name: CONTENT_POD_NAME } },
      },
      include: taskInclude,
      orderBy: { dueDate: "asc" },
    });
    const contentIds = contentCandidates.map((t) => t.id);
    const successors =
      contentIds.length > 0
        ? await prisma.task.findMany({ where: { predecessorTaskId: { in: contentIds } }, select: { predecessorTaskId: true } })
        : [];
    const hasSuccessor = new Set(successors.map((s) => s.predecessorTaskId));
    // Content → Design: waiting until it's been sent to Design. Content + Design: the Content half is approved on its
    // own (its Design half is already running and shows below as a Design task).
    const contentPending = contentCandidates
      .filter((t) => workflowOf(t) !== "CONTENT_THEN_DESIGN" || !hasSuccessor.has(t.id))
      .map((t) => ({
        ...t,
        calendarStage: (workflowOf(t) === "CONTENT_AND_DESIGN" ? "content-final" : "content") as CalendarStage,
      }));

    const designPending = (
      await prisma.task.findMany({
        where: {
          projectId: { in: calendarProjectIds },
          status: "COMPLETED",
          publishDate: { not: null },
          contentTypeId: { not: null },
          calendarApprovedAt: null,
          isUrgent: false,
          group: { pod: { name: DESIGN_POD_NAME } },
        },
        include: taskInclude,
        orderBy: { dueDate: "asc" },
      })
    ).map((t) => ({ ...t, calendarStage: "design" as CalendarStage }));

    calendarPending = [...contentPending, ...designPending];
  }

  calendarPending = calendarPending.filter(
    (t) =>
      (!fProject || t.projectId === fProject) &&
      (!fAssignee || (fAssignee === "none" ? t.assignedToId === null : t.assignedToId === fAssignee)) &&
      (!needle ||
        t.name.toLowerCase().includes(needle) ||
        t.project.name.toLowerCase().includes(needle) ||
        (t.assignedTo?.name ?? "").toLowerCase().includes(needle)),
  );

  // Posts on their way to a Design Lead, for information. Part of the default queue only, like the approvals above.
  const comingUp = (view === "action" ? await loadComingUpFromContent(user, now) : []).filter(
    (p) =>
      (!fProject || p.projectId === fProject) &&
      (!fAssignee || (fAssignee === "none" ? p.assignedToId === null : p.assignedToId === fAssignee)) &&
      (!needle ||
        p.name.toLowerCase().includes(needle) ||
        p.project.name.toLowerCase().includes(needle) ||
        (p.assignedTo?.name ?? "").toLowerCase().includes(needle)),
  );

  // A "Content + Design" post has two rows (one per half). Keep them together, Content first, ordered by the post's
  // earliest Due Date, so one post never reads as two.
  const firstDue = new Map<string, number>();
  for (const t of calendarPending) {
    const key = calendarPostKey(t);
    firstDue.set(key, Math.min(firstDue.get(key) ?? Infinity, t.dueDate?.getTime() ?? Infinity));
  }
  calendarPending.sort(
    (a, b) =>
      firstDue.get(calendarPostKey(a))! - firstDue.get(calendarPostKey(b))! ||
      calendarPostKey(a).localeCompare(calendarPostKey(b)) ||
      Number(a.calendarStage === "design") - Number(b.calendarStage === "design"),
  );

  const calendarGroups = new Map<string, { project: (typeof tasks)[number]["project"]; tasks: typeof calendarPending }>();
  for (const t of calendarPending) {
    const existing = calendarGroups.get(t.projectId);
    if (existing) {
      existing.tasks.push(t);
    } else {
      calendarGroups.set(t.projectId, { project: t.project, tasks: [t] });
    }
  }

  // Inside a project, tasks that sit in a sprint (or bugs in a bug sprint) are shown under that sprint, in the list
  // and on the board; everything else is under "No sprint". Active sprints come first, then Planned, Completed, bug
  // sprints, and "No sprint" last.
  type SprintGroup = { key: string; label: string; sub: string; rank: number; tasks: typeof tasks };
  const sprintGroupsOf = (list: typeof tasks): SprintGroup[] => {
    const map = new Map<string, SprintGroup>();
    for (const t of list) {
      let key = "none";
      let label = "No sprint";
      let sub = "";
      let rank = 5;
      if (t.sprint) {
        key = `s:${t.sprint.id}`;
        label = t.sprint.name;
        sub = t.sprint.status === "ACTIVE" ? "Active sprint" : t.sprint.status === "COMPLETED" ? "Completed sprint" : "Planned sprint";
        rank = t.sprint.status === "ACTIVE" ? 0 : t.sprint.status === "PLANNED" ? 1 : 2;
      } else if (t.bugSprint) {
        key = `b:${t.bugSprint.id}`;
        label = t.bugSprint.name;
        sub = `Bug sprint · due ${formatDate(t.bugSprint.dueDate)}`;
        rank = 3;
      }
      const g = map.get(key) ?? { key, label, sub, rank, tasks: [] };
      g.tasks.push(t);
      map.set(key, g);
    }
    return Array.from(map.values()).sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
  };
  const hasSprintGroups = (list: typeof tasks) => list.some((t) => t.sprint || t.bugSprint);

  // Flat task list for the Kanban / Calendar renderings — the very same tasks the list shows.
  const dayKey = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  const boardTasks: ViewTask[] = tasks.map((t) => ({
    id: t.id,
    projectId: t.projectId,
    name: t.parentTask ? `${t.parentTask.name} › ${t.name}` : t.name,
    status: t.status,
    onHoldFromStatus: t.onHoldFromStatus ?? null,
    taskType: t.taskType,
    priority: t.priority,
    revisionCount: t.revisionCount,
    assigneeName: t.assignedTo?.name ?? null,
    isTimerRunning: false,
    inActiveSprint: t.sprint?.status === "ACTIVE",
    sprintId: t.sprintId ?? null,
    sprintName: t.sprint?.name ?? null,
    bugSprintName: t.bugSprint?.name ?? null,
    dueKey: dayKey(t.dueDate),
    dueLabel: formatDate(t.dueDate),
    projectName: t.project.name,
    projectLabel: `${t.project.name} · ${t.project.client.name}`,
  }));
  const boardTodayKey = dayKey(now);

  // One board per project, each under its own heading — same grouping as the list.
  const kanbanByProject = (
    <div className="flex flex-col gap-6">
      {Array.from(groups.values()).map(({ project, tasks: projectTasks }) => (
        <section key={project.id} className="overflow-hidden rounded-xl border border-gs-gray/10 bg-white shadow-sm">
          <ProjectCardHeader projectId={project.id} name={project.name} client={project.client.name} count={projectTasks.length} />
          <div className="flex flex-col gap-5 bg-gs-light/40 p-3 md:p-4">
            {(hasSprintGroups(projectTasks) ? sprintGroupsOf(projectTasks) : [{ key: "all", label: "", sub: "", rank: 0, tasks: projectTasks }]).map(
              (g) => (
                <div key={g.key}>
                  {g.label && (
                    <h3 className="mb-2 flex flex-wrap items-baseline gap-x-2 px-1 text-sm font-semibold">
                      {g.label}
                      {g.sub && <span className="text-xs font-normal text-gs-gray">{g.sub}</span>}
                      <span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold tabular-nums text-gs-gray">{g.tasks.length}</span>
                    </h3>
                  )}
                  <KanbanBoard
                    tasks={boardTasks
                      .filter((b) => g.tasks.some((t) => t.id === b.id))
                      .map((b) => ({ ...b, projectLabel: undefined, projectName: undefined }))}
                    surfacePath="/my-reviews"
                  />
                </div>
              ),
            )}
          </div>
        </section>
      ))}
    </div>
  );

  return (
    <TaskDrawerProvider>
    <div>
      <PageHeader
        title="My Reviews"
        description={<>
Work submitted for your review, or still unassigned, across every project you lead a Task Group on.
</>}
      />

      {/* Filter bar — applies as you change it (search waits for a short pause). */}
      <AutoFilterForm className="mt-5 overflow-hidden rounded-xl border border-gs-gray/10 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="relative w-full sm:w-80">
            <svg
              aria-hidden
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gs-gray"
            >
              <circle cx="9" cy="9" r="5.5" />
              <path d="m13.5 13.5 3.5 3.5" />
            </svg>
            <label htmlFor="q" className="sr-only">Search</label>
            <input
              id="q"
              name="q"
              type="search"
              defaultValue={fQ}
              placeholder="Task, project or person…"
              autoComplete="off"
              className="field field-sm w-full pl-9"
            />
          </div>
        <div className="flex items-center gap-3 text-sm text-gs-gray">
          <span>
            {tasks.length} of {viewTasks.length} {viewTasks.length === 1 ? "task" : "tasks"}
          </span>
          {anyFilter && (
            <Link href="/my-reviews" className="font-medium text-gs-red hover:underline">
              Clear filters
            </Link>
          )}
        </div>
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-3 border-t border-gs-gray/10 bg-gs-light/40 px-4 py-3.5 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="view" className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Show</label>
          <Select id="view" name="view" defaultValue={view} className="field field-sm w-full">
            {Object.entries(VIEWS).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </Select>
        </div>

        {projectOptions.length > 1 && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="project" className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Project</label>
            <Select id="project" name="project" defaultValue={fProject} className="field field-sm w-full">
              <option value="">All projects</option>
              {projectOptions.map(([id, p]) => (
                <option key={id} value={id} data-sub={p.client}>{p.name}</option>
              ))}
            </Select>
          </div>
        )}

        {(assigneeOptions.length > 0 || hasUnassigned) && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="assignee" className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Assignee</label>
            <Select id="assignee" name="assignee" defaultValue={fAssignee} className="field field-sm w-full">
              <option value="">Everyone</option>
              {hasUnassigned && <option value="none">Unassigned</option>}
              {assigneeOptions.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </Select>
          </div>
        )}

        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="status" className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Status</label>
          <Select id="status" name="status" defaultValue={fStatus} className="field field-sm w-full">
            <option value="">All statuses</option>
            <option value="NEW">New</option>
            <option value="IN_PROGRESS">In Progress</option>
            <option value="REVIEW">Review</option>
            <option value="ON_HOLD">On Hold</option>
            <option value="COMPLETED">Completed</option>
          </Select>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="due" className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Due</label>
          <Select id="due" name="due" defaultValue={fDue} className="field field-sm w-full">
            <option value="">Any time</option>
            <option value="overdue">Overdue</option>
            <option value="today">Today</option>
            <option value="week">Next 7 days</option>
          </Select>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="priority" className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Priority</label>
          <Select id="priority" name="priority" defaultValue={fPriority} className="field field-sm w-full">
            <option value="">Any priority</option>
            <option value="URGENT">Urgent</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
          </Select>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="revisions" className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Revisions</label>
          <Select id="revisions" name="revisions" defaultValue={fRevisions ? String(fRevisions) : ""} className="field field-sm w-full">
            <option value="">Any</option>
            <option value="1">1 or more</option>
            <option value="2">2 or more (flagged)</option>
          </Select>
        </div>

        {hasBugs && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="type" className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Type</label>
            <Select id="type" name="type" defaultValue={fType} className="field field-sm w-full">
              <option value="">Tasks &amp; bugs</option>
              <option value="STANDARD">Tasks</option>
              <option value="BUG">Bugs</option>
            </Select>
          </div>
        )}
        </div>
      </AutoFilterForm>

      {groups.size === 0 && calendarGroups.size === 0 && (
        <p className="mt-6 text-sm text-gs-gray">
          {anyFilter && view === "action" && viewTasks.length > 0
            ? "No tasks match these filters."
            : view === "action"
              ? "Nothing waiting on your review."
              : viewTasks.length > 0
                ? "No tasks match these filters."
                : `No tasks to show for “${VIEWS[view]}”.`}
        </p>
      )}

      {calendarGroups.size > 0 && (
        <div className="mt-6 flex flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
            <div>
              <h2 className="flex items-center gap-2 font-heading text-base font-semibold tracking-tight">
                Content Calendar approvals
                <span className="rounded-full bg-gs-red/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-gs-red">
                  {calendarPending.length}
                </span>
              </h2>
              <p className="mt-0.5 text-sm text-gs-gray">
                Finished posts waiting for your sign-off: approve Content work to send it to Design, and give Design work its
                final approval. For Content + Design posts, approve each half — the post is done once both are.
              </p>
            </div>
          </div>
          {Array.from(calendarGroups.values()).map(({ project, tasks: projectTasks }) => (
            <section key={project.id} className="overflow-hidden rounded-2xl border border-gs-gray/10 bg-white shadow-sm">
              <ProjectCardHeader projectId={project.id} name={project.name} client={project.client.name} count={new Set(projectTasks.map(calendarPostKey)).size} unit="post">
                <CalendarApproveAllButton items={projectTasks.map((t) => ({ taskId: t.id, stage: t.calendarStage }))} />
              </ProjectCardHeader>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="border-b border-gs-gray/10 bg-gs-light/40 text-left text-[11px] font-semibold uppercase tracking-wider text-gs-gray/80">
                    <tr>
                      <th className="whitespace-nowrap px-4 py-3">Post</th>
                      <th className="whitespace-nowrap px-4 py-3">Stage</th>
                      <th className="whitespace-nowrap px-4 py-3">Assignee</th>
                      <th className="whitespace-nowrap px-4 py-3">Due</th>
                      <th className="px-4 py-3 text-right">
                        <span className="sr-only">Approve</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {projectTasks.map((t) => (
                      <TaskRow key={t.id} taskId={t.id} projectId={t.projectId} className="border-t border-gs-gray/10">
                        <td className="px-4 py-3">
                          <Link href={`/projects/${t.projectId}/tasks/${t.id}`} className="font-medium hover:text-gs-red hover:underline">
                            {t.name}
                          </Link>
                          {workflowOf(t) === "CONTENT_AND_DESIGN" && (
                            <span className="block text-xs text-gs-gray">
                              {WORKFLOW_LABEL.CONTENT_AND_DESIGN} · {t.calendarStage === "design" ? "Design" : "Content"} half
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                              t.calendarStage === "design" ? "bg-violet-50 text-violet-700" : "bg-sky-50 text-sky-700"
                            }`}
                          >
                            {t.calendarStage === "content"
                              ? "Content done → Design"
                              : t.calendarStage === "content-final"
                                ? "Content done → Final"
                                : "Design done → Final"}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          {t.assignedTo ? (
                            <span className="inline-flex items-center gap-2 text-gs-black/80">
                              <span
                                aria-hidden
                                className="flex h-6 w-6 items-center justify-center rounded-full bg-gs-light text-[11px] font-semibold text-gs-gray"
                              >
                                {t.assignedTo.name.charAt(0).toUpperCase()}
                              </span>
                              {t.assignedTo.name}
                            </span>
                          ) : (
                            <span className="text-gs-gray">Unassigned</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 tabular-nums text-gs-gray">{formatDate(t.dueDate)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <span className="inline-flex items-center gap-2">
                            <CalendarRevisionButton taskId={t.id} name={t.name} />
                            <CalendarApproveButton taskId={t.id} stage={t.calendarStage} name={t.name} />
                          </span>
                        </td>
                      </TaskRow>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}

      {comingUp.length > 0 && <ComingUpFromContent posts={comingUp} />}

      {groups.size > 0 && (
      <div className="mt-6">
      <BulkStatusProvider surfacePath="/my-reviews">
      <TaskViews
        surfacePath="/my-reviews"
        tasks={boardTasks}
        todayKey={boardTodayKey}
        showFilters={false}
        defaultMode="kanban"
        kanbanView={kanbanByProject}
      >
      <div className="flex flex-col gap-6">
        {Array.from(groups.values()).map(({ project, tasks: projectTasks }) => (
          <section key={project.id} className="overflow-hidden rounded-xl border border-gs-gray/10 bg-white shadow-sm">
            <ProjectCardHeader projectId={project.id} name={project.name} client={project.client.name} count={projectTasks.length} />
            <div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="border-b border-gs-gray/10 bg-gs-light/40 text-left text-[11px] font-semibold uppercase tracking-wider text-gs-gray/80">
                    <tr>
                      <th className="w-10 px-4 py-3">
                        <SelectAll ids={projectTasks.filter((t) => t.status !== "COMPLETED").map((t) => t.id)} />
                      </th>
                      <th className="whitespace-nowrap px-4 py-3">Task</th>
                      <th className="whitespace-nowrap px-4 py-3">Assignee</th>
                      <th className="whitespace-nowrap px-4 py-3">Due Date</th>
                      <th className="whitespace-nowrap px-4 py-3">Sprint</th>
                      <th className="whitespace-nowrap px-4 py-3">Status</th>
                      <th className="whitespace-nowrap px-4 py-3">Priority</th>
                      <th className="whitespace-nowrap px-4 py-3">Revisions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sprintGroupsOf(projectTasks).flatMap((g) => [
                      ...(hasSprintGroups(projectTasks)
                        ? [
                            <tr key={`h-${g.key}`} className="border-t border-gs-gray/10 bg-gs-light/60">
                              <td colSpan={8} className="px-4 py-2 text-xs">
                                <span className="font-semibold text-gs-black/80">{g.label}</span>
                                {g.sub && <span className="ml-2 text-gs-gray">{g.sub}</span>}
                                <span className="ml-2 tabular-nums text-gs-gray">· {g.tasks.length}</span>
                              </td>
                            </tr>,
                          ]
                        : []),
                      ...g.tasks.map((t) => {
                      // A completed task is never overdue — only still-open work shows days late.
                      const late = t.status === "COMPLETED" ? null : daysOverdue(t.dueDate, t.assignedTo?.location, now);
                      return (
                        <TaskRow key={t.id} taskId={t.id} projectId={t.projectId} className="border-t border-gs-gray/10">
                          <td className="w-10 px-4 py-3">{t.status !== "COMPLETED" && <RowSelect id={t.id} name={t.name} />}</td>
                          <td className="px-4 py-3">
                            <Link href={`/projects/${t.projectId}/tasks/${t.id}`} className="font-medium hover:underline">
                              {t.parentTask ? `${t.parentTask.name} › ${t.name}` : t.name}
                            </Link>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            {t.assignedTo ? (
                              <span className="text-gs-gray">{t.assignedTo.name}</span>
                            ) : (
                              <span className="font-medium text-gs-red">Not Assigned</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-gs-gray">
                            {formatDate(t.dueDate)}
                            {late !== null && (
                              <span className={late > 0 ? "ml-1 text-gs-red" : "ml-1 text-gs-gray"}>
                                ({late} day{late === 1 ? "" : "s"})
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            {t.sprint ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-gs-light px-2.5 py-0.5 text-xs font-medium">
                                {t.sprint.name}
                                {t.sprint.status === "ACTIVE" && <span className="text-green-600">· Active</span>}
                              </span>
                            ) : (
                              <span className="text-gs-gray/60">—</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <TaskStatusChip status={t.status} label={statusLabel(t.status, t.taskType)} />
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-gs-gray">{t.priority}</td>
                          <td className="px-4 py-3">
                            <span
                              className={
                                t.revisionCount >= 2
                                  ? "text-gs-red"
                                  : t.revisionCount === 1
                                    ? "text-amber-600"
                                    : "text-gs-gray"
                              }
                            >
                              {t.revisionCount}
                            </span>
                          </td>
                        </TaskRow>
                      );
                    }),
                    ])}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        ))}
      </div>
      </TaskViews>
      </BulkStatusProvider>
      </div>
      )}
    </div>
    </TaskDrawerProvider>
  );
}
