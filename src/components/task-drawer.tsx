"use client";

import { createContext, useContext, useEffect, useRef, useState, useTransition, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/toast";
import { CopyTaskLink } from "@/components/copy-task-link";
import { getTaskDrawerData, type TaskDrawerData } from "@/lib/actions/task-drawer";
import { changeTaskStatusByDrag } from "@/lib/actions/task-status";
import { reassignTask } from "@/lib/actions/tasks";
import { setTaskSprint } from "@/lib/actions/sprints";
import { setTaskPriority, setTaskSeverity } from "@/lib/actions/task-attributes";
import { addComment, getMentionCandidates } from "@/lib/actions/comments";
import { CommentText } from "@/components/comment-text";
import { MentionTextarea } from "@/components/mention-textarea";
import { startTimer, stopTimer } from "@/lib/actions/time-tracking";
import { LiveElapsed } from "@/components/live-elapsed";
import { formatDuration } from "@/lib/format";
import { LinkifiedText } from "@/components/linkified-text";
import { TaskDescriptionEditor } from "@/components/task-description-editor";
import { updateTaskDescription } from "@/lib/actions/tasks";
import { getCreatableProjects, getTaskCreateOptions, type TaskCreateOptions } from "@/lib/actions/task-create";
import { CreateTaskPanel } from "@/components/create-task-panel";
import { formatLocalDate, formatLocalTime } from "@/lib/timezone";
import { isFailure, noticeOf, readableError } from "@/lib/action-result";
import { Select } from "@/components/select";
import { TaskStatusChip, PriorityPill } from "@/components/task-chips";

// Quick-edit task drawer. A right-side slide-over rendered over the current view — opening it
// does NOT navigate, so the underlying view's scroll position and filters are preserved. Inline
// edit of Status, Assignee, Severity, Sprint, Priority and Comments; everything heavier stays one
// click away via "Open full view". Works for tasks AND bugs across every discipline: fields that
// only apply to some work self-hide (Severity on bugs only, Sprint where Sprint Workflow is on),
// and the drawer is cross-project — each opened task carries its own project context — so the same
// provider serves both the single-project board and the cross-project My Tasks surface.

type DrawerApi = {
  /** Open the edit drawer for an existing task. */
  openTask: (taskId: string) => void;
  /** Open the create drawer. Pass a project (and optionally a group) to pre-select it; with no
   * project the picker defaults to the user's first creatable project. */
  openCreate: (projectId?: string, groupId?: string, opts?: { bug?: boolean; bugSprintId?: string; sprintId?: string }) => void;
};
const TaskDrawerContext = createContext<DrawerApi | null>(null);
/** Returns the drawer API, or null when no drawer provider is mounted — callers fall back to
 * normal full-page navigation in that case. */
export function useTaskDrawer(): DrawerApi | null {
  return useContext(TaskDrawerContext);
}

const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"];
const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];
const PRIORITY_LABELS: Record<string, string> = { LOW: "Low", MEDIUM: "Medium", HIGH: "High", URGENT: "Urgent" };
const SEVERITY_LABELS: Record<string, string> = { CRITICAL: "Critical", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };

function fd(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

const selectClass = "field field-sm w-full border-transparent! bg-transparent! font-medium hover:border-gs-gray/30! hover:bg-white!";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-3 py-2.5">
      <span className="pt-2 text-[13px] text-gs-gray">{label}</span>
      <div className="flex min-w-0 flex-col gap-1.5">{children}</div>
    </label>
  );
}

export function TaskDrawerProvider({ children }: { children: React.ReactNode }) {
  const [taskId, setTaskId] = useState<string | null>(null);
  const [data, setData] = useState<TaskDrawerData | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, startTransition] = useTransition();
  // The comment being written, with its @mentions in stored form; bumping commentBox remounts (clears) the box.
  const [commentText, setCommentText] = useState("");
  const [commentBox, setCommentBox] = useState(0);
  const [tab, setTab] = useState<"overview" | "comments" | "subtasks" | "links">("overview");
  const [closing, setClosing] = useState(false); // slide-out in progress
  const closeTimer = useRef<number | null>(null);
  // Create mode (final build): the same slide-over, in create rather than edit form.
  const [creating, setCreating] = useState(false);
  const [createOptions, setCreateOptions] = useState<TaskCreateOptions | null>(null);
  const [createProjects, setCreateProjects] = useState<{ id: string; name: string; clientName: string }[] | null>(null);
  const [createInitialGroupId, setCreateInitialGroupId] = useState<string | null>(null);
  const [createLoading, setCreateLoading] = useState(false);
  const [createProjectLocked, setCreateProjectLocked] = useState(false);
  const [createBugMode, setCreateBugMode] = useState(false);
  const [createBugSprintId, setCreateBugSprintId] = useState<string | null>(null);
  const [createSprintId, setCreateSprintId] = useState<string | null>(null);
  const { addToast } = useToast();
  const router = useRouter();

  const load = useCallback(
    async (id: string) => {
      setLoading(true);
      try {
        const result = await getTaskDrawerData(id);
        if (isFailure(result)) {
          addToast(result.error, "error");
          setTaskId(null);
        } else {
          setData(result);
        }
      } catch (e) {
        addToast(readableError(e), "error");
        setTaskId(null);
      } finally {
        setLoading(false);
      }
    },
    [addToast],
  );

  const openTask = useCallback(
    (id: string) => {
      setCreating(false); // edit and create are mutually exclusive
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
      setClosing(false);
      setTaskId(id);
      setData(null);
      setCommentText("");
      setTab("overview");
      void load(id);
    },
    [load],
  );

  // Closing slides the panel back out before it unmounts, mirroring the slide-in.
  const close = useCallback(() => {
    setClosing(true);
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      setTaskId(null);
      setData(null);
      setClosing(false);
    }, 220);
  }, []);

  useEffect(() => {
    if (!taskId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [taskId, close]);

  const closeCreate = useCallback(() => {
    setCreating(false);
    setCreateOptions(null);
    setCreateInitialGroupId(null);
  }, []);

  // Opened from inside a project (projectId given): the task belongs to THAT project, so the panel
  // shows Project Name and Cluster as fixed, read-only fields. Opened from a cross-project surface
  // (My Tasks): a picker limited to the user's own projects.
  const openCreate = useCallback(
    (projectId?: string, groupId?: string, opts?: { bug?: boolean; bugSprintId?: string; sprintId?: string }) => {
      setTaskId(null);
      setData(null);
      setCreating(true);
      setCreateBugMode(!!opts?.bug);
      setCreateBugSprintId(opts?.bugSprintId ?? null);
      setCreateSprintId(opts?.sprintId ?? null);
      setCreateProjectLocked(!!projectId);
      setCreateInitialGroupId(groupId ?? null);
      setCreateOptions(null);
      setCreateProjects(null);
      setCreateLoading(true);
      void (async () => {
        try {
          let pid = projectId;
          if (!pid) {
            const projs = await getCreatableProjects({ bugsOnly: !!opts?.bug });
            if (isFailure(projs)) {
              addToast(projs.error, "error");
              setCreating(false);
              return;
            }
            setCreateProjects(projs);
            pid = projs[0]?.id;
            if (!pid) {
              addToast("You aren't assigned to any project you can add a task to yet.", "error");
              setCreating(false);
              return;
            }
          }
          const options = await getTaskCreateOptions(pid);
          if (isFailure(options)) {
            addToast(options.error, "error");
            setCreating(false);
            return;
          }
          setCreateOptions(options);
        } catch (e) {
          addToast(readableError(e), "error");
          setCreating(false);
        } finally {
          setCreateLoading(false);
        }
      })();
    },
    [addToast],
  );

  const changeCreateProject = useCallback(
    (projectId: string) => {
      setCreateOptions(null);
      setCreateInitialGroupId(null);
      setCreateLoading(true);
      getTaskCreateOptions(projectId)
        .then((options) => {
          if (isFailure(options)) addToast(options.error, "error");
          else setCreateOptions(options);
        })
        .catch((e) => addToast(readableError(e), "error"))
        .finally(() => setCreateLoading(false));
    },
    [addToast],
  );

  const onCreated = useCallback(() => {
    closeCreate();
    router.refresh();
    // Lets an open list (e.g. an expanded sprint) reload itself.
    window.dispatchEvent(new Event("gs:task-created"));
  }, [closeCreate, router]);

  // Every inline edit runs through here: perform the mutation, re-fetch the drawer's own data,
  // and refresh the underlying view (RSC) so the board/list reflects the change too.
  // Server actions return { ok: false, error } for an expected problem; that message is shown as a
  // toast and the drawer reloads so a rejected change snaps back to the real value (QA A-01, E-02).
  function runEdit(fn: () => Promise<unknown>, onDone?: () => void) {
    startTransition(async () => {
      try {
        const result = await fn();
        if (isFailure(result)) {
          addToast(result.error, "error");
        } else {
          const notice = noticeOf(result);
          if (notice) addToast(notice, "success");
          onDone?.();
        }
        if (taskId) await load(taskId);
        router.refresh();
      } catch (e) {
        addToast(readableError(e), "error");
        if (taskId) await load(taskId);
      }
    });
  }

  function submitComment() {
    const text = commentText.trim();
    if (!text || !taskId || !data) return;
    const projectId = data.projectId;
    runEdit(
      () => addComment(projectId, taskId, fd({ text })),
      () => {
        setCommentText("");
        setCommentBox((k) => k + 1);
      },
    );
  }

  return (
    <TaskDrawerContext.Provider value={{ openTask, openCreate }}>
      {children}
      {creating && (
        <CreateTaskPanel
          projects={createProjects}
          projectLocked={createProjectLocked}
          bugMode={createBugMode}
          options={createOptions}
          loading={createLoading}
          initialGroupId={createInitialGroupId}
          initialBugSprintId={createBugSprintId}
          initialSprintId={createSprintId}
          onProjectChange={changeCreateProject}
          onClose={closeCreate}
          onCreated={onCreated}
        />
      )}
      {taskId && (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true">
          <div
            className={`absolute inset-0 bg-black/30 ${closing ? "anim-fade-out" : "anim-fade-in"}`}
            onClick={close}
            aria-hidden
          />
          <div
            className={`relative z-10 flex h-full w-full max-w-[30rem] flex-col bg-white shadow-2xl ${
              closing ? "anim-slide-right-out" : "anim-slide-right"
            }`}
          >
            {!data ? (
              <div className="flex flex-col gap-4 p-6" aria-busy="true">
                <div className="h-3 w-40 animate-pulse rounded bg-gs-gray/15" />
                <div className="h-6 w-3/4 animate-pulse rounded bg-gs-gray/15" />
                <div className="mt-4 grid grid-cols-2 gap-4">
                  <div className="h-14 animate-pulse rounded bg-gs-gray/10" />
                  <div className="h-14 animate-pulse rounded bg-gs-gray/10" />
                  <div className="col-span-2 h-14 animate-pulse rounded bg-gs-gray/10" />
                </div>
              </div>
            ) : (
              <>
                <div className="border-b border-gs-gray/15 px-6 pb-4 pt-5">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 text-xs text-gs-gray">
                      {data.projectName} · {data.clientName}
                      {data.discipline ? ` · ${data.discipline}` : ""}
                    </p>
                    <div className="flex shrink-0 items-center gap-2">
                      <CopyTaskLink projectId={data.projectId} taskId={data.id} label="Copy link" className="inline-flex items-center rounded-md border border-gs-gray/25 px-2.5 py-1 text-xs font-medium text-gs-gray hover:border-gs-gray/50 hover:text-gs-black" />
                      <button type="button" onClick={close} aria-label="Close" className="flex h-7 w-7 items-center justify-center rounded-md text-lg leading-none text-gs-gray hover:bg-gs-black/5 hover:text-gs-black">✕</button>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <h2 className="font-heading text-xl font-semibold leading-snug">{data.name}</h2>
                    {data.taskType === "BUG" && (
                      <span className="rounded-full bg-gs-red/10 px-2 py-0.5 text-[10px] font-semibold uppercase text-gs-red">Bug</span>
                    )}
                    {data.hasChain && (
                      <span className="rounded-full bg-gs-black/5 px-2 py-0.5 text-[10px] font-semibold uppercase">Round {data.round}</span>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-gs-gray">
                    <TaskStatusChip status={data.status} label={data.statusLabel} />
                    <PriorityPill priority={data.priority} />
                    <span>Due {data.dueDateLabel}</span>
                    <span>{data.taskType === "BUG" ? "Reopens" : "Revisions"}: {data.revisionCount}</span>
                  </div>
                </div>

                <div role="tablist" aria-label="Task sections" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-gs-gray/15 px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {(
                    [
                      { key: "overview", label: "Overview", count: 0 },
                      { key: "comments", label: "Comments", count: data.comments.length },
                      ...(data.subtasks.length > 0 ? [{ key: "subtasks", label: "Subtasks", count: data.subtasks.length }] : []),
                      ...(data.links.length > 0 ? [{ key: "links", label: "Links", count: data.links.length }] : []),
                    ] as { key: "overview" | "comments" | "subtasks" | "links"; label: string; count: number }[]
                  ).map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      role="tab"
                      aria-selected={tab === t.key}
                      onClick={() => setTab(t.key)}
                      className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition-colors ${
                        tab === t.key ? "border-gs-red text-gs-black" : "border-transparent text-gs-gray hover:text-gs-black"
                      }`}
                    >
                      {t.label}
                      {t.count > 0 && (
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                            tab === t.key ? "bg-gs-red/10 text-gs-red" : "bg-gs-light text-gs-gray"
                          }`}
                        >
                          {t.count}
                        </span>
                      )}
                    </button>
                  ))}
                </div>

                <div className={`flex-1 overflow-y-auto px-6 py-5 transition-opacity ${pending || loading ? "opacity-60" : ""}`}>
                  {data.canTrackTime && (
                    <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-gs-gray/15 bg-gs-light/70 px-4 py-3">
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Time tracked</p>
                        <p className="mt-0.5 font-heading text-xl font-semibold tabular-nums">
                          {formatDuration(data.loggedSeconds)}
                        </p>
                        {data.timerRunning && data.timerSinceIso && (
                          <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-gs-red">
                            <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-gs-red" />
                            Running · <LiveElapsed startedAtIso={data.timerSinceIso} />
                          </p>
                        )}
                      </div>
                      {data.timerRunning ? (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() =>
                            runEdit(() => stopTimer(data.projectId, data.id, fd({})), () => addToast("Timer stopped.", "success"))
                          }
                          className="btn btn-danger btn-sm shrink-0"
                        >
                          ■ Stop timer
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() =>
                            runEdit(() => startTimer(data.projectId, data.id, fd({})), () => addToast("Timer started.", "success"))
                          }
                          className="btn btn-primary btn-sm shrink-0"
                        >
                          ▶ Start timer
                        </button>
                      )}
                    </div>
                  )}

                  {tab === "overview" && (
                    <>
                  <div className="divide-y divide-gs-gray/10">
                <Field label="Status">
                  {data.statusOptions.length > 1 ? (
                    <Select
                      className={selectClass}
                      disabled={pending}
                      value={data.status}
                      onChange={(e) => {
                        const target = e.target.value;
                        if (target && target !== data.status) {
                          runEdit(() => changeTaskStatusByDrag(data.id, target, `/projects/${data.projectId}`));
                        }
                      }}
                    >
                      {data.statusOptions.map((o) => (
                        <option key={`${o.value}-${o.label}`} value={o.value} disabled={o.disabled}>
                          {o.label}
                          {o.hint ? ` — ${o.hint}` : ""}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    // Nothing this user may change it to — show the status instead of a dropdown
                    // full of moves that would only be refused (QA B-02, E-01).
                    <p className="px-2.5 py-2 text-sm font-medium">{data.statusLabel}</p>
                  )}
                </Field>

                {data.canReassign && (
                  <Field label={data.reassignBugMode ? "Assignee (hand bug to)" : "Assignee"}>
                    <Select
                      className={selectClass}
                      disabled={pending}
                      value={data.assignedToId ?? ""}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v && v !== data.assignedToId) runEdit(() => reassignTask(data.id, fd({ assignedToId: v })));
                      }}
                    >
                      {/* The current assignee stays as the selected label; every other option is a
                          different person (QA F-01 — same person = Send to Revision). */}
                      {data.assignees.map((a) => (
                        <option key={a.id} value={a.id} disabled={a.id === data.assignedToId}>
                          {a.name}
                          {a.id === data.assignedToId ? " (current)" : ""}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                {!data.canReassign && (
                  <Field label="Assignee">
                    <p className="px-2.5 py-2 text-sm font-medium">{data.assignedToName ?? "Unassigned"}</p>
                  </Field>
                )}

                <Field label="Priority">
                  {data.canEditAttributes ? (
                    <Select
                      className={selectClass}
                      disabled={pending}
                      value={data.priority}
                      onChange={(e) => runEdit(() => setTaskPriority(data.id, fd({ priority: e.target.value })))}
                    >
                      {PRIORITIES.map((p) => (
                        <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>
                      ))}
                    </Select>
                  ) : (
                    <p className="px-2.5 py-2 text-sm font-medium">{PRIORITY_LABELS[data.priority] ?? data.priority}</p>
                  )}
                </Field>

                {data.taskType === "BUG" && (
                  <Field label="Severity">
                    {data.canEditAttributes ? (
                      <Select
                        className={selectClass}
                        disabled={pending}
                        value={data.severity ?? ""}
                        onChange={(e) => runEdit(() => setTaskSeverity(data.id, fd({ severity: e.target.value })))}
                      >
                        {data.severity === null && <option value="">—</option>}
                        {SEVERITIES.map((s) => (
                          <option key={s} value={s}>{SEVERITY_LABELS[s]}</option>
                        ))}
                      </Select>
                    ) : (
                      <p className="px-2.5 py-2 text-sm font-medium">{data.severity ? SEVERITY_LABELS[data.severity] : "—"}</p>
                    )}
                  </Field>
                )}

                {data.canManageSprint && (
                  <Field label="Sprint">
                    <Select
                      className={selectClass}
                      disabled={pending}
                      value={data.sprintId ?? ""}
                      onChange={(e) => runEdit(() => setTaskSprint(data.id, fd({ sprintId: e.target.value })))}
                    >
                      <option value="">Backlog (no sprint)</option>
                      {data.sprints.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}{s.status === "ACTIVE" ? " · Active" : s.status === "COMPLETED" ? " · Completed" : ""}</option>
                      ))}
                    </Select>
                    {data.sprints.length === 0 && (
                      <span className="text-xs text-gs-gray">
                        No open sprints yet — a Lead creates one from the project page.
                      </span>
                    )}
                  </Field>
                )}

                  </div>

                  {/* Everything else about the task, read-only — so nothing needs the full page just to be read. */}
                  {(data.description || data.stepsToReproduce || data.canEditDescription) && (
                    <div className="mt-6 flex flex-col gap-4 border-t border-gs-gray/10 pt-5">
                      {(data.description || data.canEditDescription) && (
                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Description</p>
                          <div className="mt-1.5">
                            <TaskDescriptionEditor
                              description={data.description}
                              canEdit={data.canEditDescription}
                              action={updateTaskDescription.bind(null, data.id)}
                              onSaved={() => {
                                void load(data.id);
                                router.refresh();
                              }}
                            />
                          </div>
                        </div>
                      )}
                      {data.stepsToReproduce && (
                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Steps to reproduce</p>
                          <LinkifiedText text={data.stepsToReproduce} className="mt-1.5 text-sm leading-relaxed" />
                        </div>
                      )}
                    </div>
                  )}

                  {data.bugImages.length > 0 && (
                    <div className="mt-6 border-t border-gs-gray/10 pt-5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Screenshots</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {data.bugImages.map((img) => (
                          <a key={img.id} href={img.url} target="_blank" rel="noopener noreferrer" title={img.filename}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={img.url} alt={img.filename} className="h-20 w-28 rounded-md border border-gs-gray/20 object-cover hover:opacity-80" />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-6 border-t border-gs-gray/10 pt-5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Details</p>
                    <dl className="mt-2 divide-y divide-gs-gray/10 text-sm">
                      {[
                        ["Created by", data.createdByName],
                        ["Created on", data.createdAtLabel],
                        ["Due date", data.dueDateLabel],
                        ...(data.environmentLabel ? [["Environment", data.environmentLabel]] : []),
                        ...(data.taskType === "BUG" && data.page ? [["Page", `${data.page.name}`]] : []),
                        ...(data.taskType === "BUG" ? [["Bug sprint", data.bugSprintName ?? "Not in a bug sprint"]] : []),
                        ["Project", `${data.projectName} · ${data.clientName}`],
                        ...(data.groupName ? [["Team", data.groupName]] : []),
                        ["Time logged", data.loggedSeconds > 0 ? formatDuration(data.loggedSeconds) : "None yet"],
                      ].map(([label, value]) => (
                        <div key={label} className="flex items-start justify-between gap-4 py-2">
                          <dt className="text-gs-gray">{label}</dt>
                          <dd className="text-right font-medium">
                            {label === "Page" && data.page ? (
                              <a href={data.page.url} target="_blank" rel="noopener noreferrer" title={data.page.url} className="text-gs-red hover:underline">
                                {value} ↗
                              </a>
                            ) : (
                              value
                            )}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>

                    </>
                  )}
                  {tab === "links" && (
                    <>
                  {data.links.length > 0 && (
                    <div className="">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Links · {data.links.length}</p>
                      <ul className="mt-2 flex flex-col gap-1.5">
                        {data.links.map((l) => (
                          <li key={l.id}>
                            <a
                              href={l.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={l.url}
                              className="block truncate rounded-md border border-gs-gray/15 px-3 py-2 text-sm font-medium text-gs-red hover:bg-gs-light"
                            >
                              {l.label || l.url}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                    </>
                  )}
                  {tab === "subtasks" && (
                    <>
                  {data.subtasks.length > 0 && (
                    <div className="">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">Subtasks · {data.subtasks.length}</p>
                      <ul className="mt-2 flex flex-col gap-1.5">
                        {data.subtasks.map((s) => (
                          <li key={s.id}>
                            <Link
                              href={`/projects/${data.projectId}/tasks/${s.id}`}
                              className="flex items-center justify-between gap-3 rounded-md border border-gs-gray/15 px-3 py-2 text-sm hover:bg-gs-light"
                            >
                              <span className="min-w-0 truncate font-medium">{s.name}</span>
                              <span className="shrink-0 text-xs text-gs-gray">
                                {s.assigneeName ?? "Unassigned"} · {s.statusLabel}
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                    </>
                  )}
                  {tab === "comments" && (
                    <>
                  {/* Comments — add + view inline; edit/delete stay in the full view. */}
                  <div className="">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-gs-gray">
                      Comments{data.comments.length > 0 ? ` · ${data.comments.length}` : ""}
                    </p>
                    <div className="mt-3 flex flex-col gap-2.5">
                      {data.comments.length === 0 ? (
                        <p className="text-sm text-gs-gray">No comments yet.</p>
                      ) : (
                        data.comments.map((c) => (
                          <div key={c.id} className="rounded-lg bg-gs-light px-3.5 py-2.5 text-sm">
                            <p className="text-[11px] text-gs-gray">
                              <span className="font-medium text-gs-black/80">{c.author.name}</span> · {formatLocalDate(new Date(c.createdAt), data.viewerLocation)} {formatLocalTime(new Date(c.createdAt), data.viewerLocation)}{c.isEdited ? " · edited" : ""}
                            </p>
                            <CommentText text={c.text} viewerId={data.currentUserId} className="mt-1" />
                          </div>
                        ))
                      )}
                    </div>
                    <MentionTextarea
                      key={`${data.id}-${commentBox}`}
                      onEncodedChange={setCommentText}
                      loadCandidates={() => getMentionCandidates(data.projectId, data.id)}
                      rows={2}
                      placeholder="Add a comment… Type @ to tag someone."
                      aria-label="Add a comment"
                      className="field field-sm mt-3 w-full py-2"
                    />
                    <div className="mt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={submitComment}
                        disabled={pending || !commentText.trim()}
                        className="btn btn-dark btn-sm"
                      >
                        Comment
                      </button>
                    </div>
                  </div>
                    </>
                  )}
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-gs-gray/15 bg-white px-6 py-3.5">
                  <p className="text-[11px] leading-snug text-gs-gray">
                    Edit links, add subtasks, hand off and see the full history in the full view.
                  </p>
                  <Link href={data.fullViewHref} className="btn btn-secondary btn-sm shrink-0">
                    Open full view ↗
                  </Link>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </TaskDrawerContext.Provider>
  );
}

/** Renders a task title as either a drawer trigger (whenever a drawer provider is mounted) or a
 * normal link to the full page (when it isn't). Shared by the List/Kanban/Calendar surfaces and
 * My Tasks. */
export function TaskOpener({
  taskId,
  projectId,
  className,
  children,
}: {
  taskId: string;
  projectId: string;
  className?: string;
  children: React.ReactNode;
}) {
  const api = useTaskDrawer();
  if (api) {
    return (
      <button type="button" onClick={() => api.openTask(taskId)} className={className}>
        {children}
      </button>
    );
  }
  return (
    <Link href={`/projects/${projectId}/tasks/${taskId}`} className={className}>
      {children}
    </Link>
  );
}
