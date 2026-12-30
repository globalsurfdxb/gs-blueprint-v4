import Link from "next/link";
import type { CurrentUser } from "@/lib/auth";
import { ledGroupsWhere, CONTENT_POD_NAME, DESIGN_POD_NAME } from "@/lib/permissions";
import { calendarDueDate } from "@/lib/calendar-workflow";
import { statusLabel } from "@/lib/bug";
import { formatDate } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { getLocalDateString } from "@/lib/timezone";
import { TaskStatusChip } from "@/components/task-chips";

/** A finished post nobody approved is dropped from the list after this long, so old ones don't pile up. */
const AWAITING_APPROVAL_WINDOW_DAYS = 30;

/**
 * "Content → Design" posts still with the Content team, on projects whose Design team this person leads or co-leads.
 * Design's own task is only created once the Social Media Lead approves the content (approveCalendarHandoffToDesign),
 * so until then this is the only place the Design Lead can see the post. For information only: it gives no access to
 * the Content task itself. Once the Design task exists, the post drops off this list and that task takes over.
 */
export async function loadComingUpFromContent(user: CurrentUser, now: Date) {
  // A Lead an Admin has restricted to their own tasks sees no other team's work.
  if (user.restrictToOwnTasks) return [];

  const since = new Date(now.getTime() - AWAITING_APPROVAL_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const posts = await prisma.task.findMany({
    where: {
      taskType: "STANDARD",
      parentTaskId: null,
      isUrgent: false, // urgent posts don't go through the Content → Design chain
      publishDate: { not: null },
      contentTypeId: { not: null },
      group: { pod: { name: CONTENT_POD_NAME } },
      successorTask: null, // not sent to Design yet
      AND: [
        // Entries from before workflows existed have none and run the same chain (see workflowOf).
        { OR: [{ calendarWorkflow: "CONTENT_THEN_DESIGN" }, { calendarWorkflow: null }] },
        { OR: [{ status: { not: "COMPLETED" } }, { completedAt: { gte: since } }] },
      ],
      project: {
        status: { not: "COMPLETED" },
        archivedAt: null,
        taskGroups: { some: { ...ledGroupsWhere(user), pod: { name: DESIGN_POD_NAME } } },
      },
    },
    select: {
      id: true,
      name: true,
      status: true,
      publishDate: true,
      projectId: true,
      project: { select: { name: true, client: { select: { name: true } } } },
      assignedToId: true,
      assignedTo: { select: { name: true } },
      contentType: { select: { name: true, designLeadTimeDays: true } },
    },
    orderBy: [{ publishDate: "asc" }, { name: "asc" }],
  });

  const today = getLocalDateString(user.location, now);
  return posts.map((p) => ({
    ...p,
    // The Due Date the Design task would get if the content were approved today.
    designDue: calendarDueDate(p.publishDate!, p.contentType!.designLeadTimeDays, today),
  }));
}

export type ComingUpPost = Awaited<ReturnType<typeof loadComingUpFromContent>>[number];

export function ComingUpFromContent({ posts }: { posts: ComingUpPost[] }) {
  return (
    <section className="mt-6" aria-labelledby="coming-up-heading">
      <h2 id="coming-up-heading" className="flex items-center gap-2 font-heading text-base font-semibold tracking-tight">
        Coming up from Content
        <span className="rounded-full bg-gs-light px-2 py-0.5 text-xs font-semibold tabular-nums text-gs-gray">{posts.length}</span>
      </h2>
      <p className="mt-0.5 text-sm text-gs-gray">
        Posts the Content team is working on that come to Design next. Each one becomes a Design task for you to assign once
        its content is approved.
      </p>
      {/* Bounded height: a busy month must not push the tasks that need action off the page. */}
      <div
        tabIndex={0}
        role="region"
        aria-labelledby="coming-up-heading"
        className="mt-3 max-h-96 overflow-auto rounded-2xl border border-gs-gray/10 bg-white shadow-sm"
      >
        <table className="w-full min-w-[820px] text-sm">
          <thead className="sticky top-0 z-10 bg-gs-light text-left text-[11px] font-semibold uppercase tracking-wider text-gs-gray/80">
            <tr>
              <th className="whitespace-nowrap px-4 py-3">Post</th>
              <th className="whitespace-nowrap px-4 py-3">Project</th>
              <th className="whitespace-nowrap px-4 py-3">Content writer</th>
              <th className="whitespace-nowrap px-4 py-3">Content status</th>
              <th className="whitespace-nowrap px-4 py-3">Likely design due</th>
              <th className="whitespace-nowrap px-4 py-3">Publish date</th>
            </tr>
          </thead>
          <tbody>
            {posts.map((p) => (
              <tr key={p.id} className="border-t border-gs-gray/10">
                <td className="px-4 py-3">
                  <span className="font-medium">{p.name}</span>
                  <span className="block text-xs text-gs-gray">{p.contentType!.name}</span>
                </td>
                <td className="px-4 py-3">
                  <Link href={`/projects/${p.projectId}`} className="hover:text-gs-red hover:underline">
                    {p.project.name}
                  </Link>
                  <span className="block text-xs text-gs-gray">{p.project.client.name}</span>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-gs-gray">{p.assignedTo?.name ?? "Not assigned yet"}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  {p.status === "COMPLETED" ? (
                    <span className="inline-flex items-center rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-700">
                      Done, awaiting approval
                    </span>
                  ) : (
                    <TaskStatusChip status={p.status} label={statusLabel(p.status, "STANDARD")} />
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatDate(p.designDue)}</td>
                <td className="whitespace-nowrap px-4 py-3 tabular-nums text-gs-gray">{formatDate(p.publishDate!)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
