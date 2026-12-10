import Link from "next/link";
import { statusLabel } from "@/lib/bug";
import type { UrgentTask } from "@/lib/urgent-tasks";
import { EmptyState, ProjectLabel } from "@/components/dashboard-ui";
import { TaskStatusChip } from "@/components/task-chips";

/** Open urgent tasks as a table — shared by the dashboards' Urgent card and the Urgent page, so both read the same. */
export function UrgentTaskTable({ tasks, emptyText }: { tasks: UrgentTask[]; emptyText: string }) {
  if (tasks.length === 0) return <EmptyState text={emptyText} />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="border-b border-gs-gray/10 bg-gs-light/60 text-left text-[11px] font-semibold uppercase tracking-wider text-gs-gray">
          <tr>
            <th className="whitespace-nowrap px-4 py-2">Task</th>
            <th className="whitespace-nowrap px-4 py-2">Project</th>
            <th className="whitespace-nowrap px-4 py-2">Assignee</th>
            <th className="whitespace-nowrap px-4 py-2">Status</th>
            <th className="whitespace-nowrap px-4 py-2">Due Date</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.id} className="border-t border-gs-gray/10">
              <td className="px-4 py-2.5">
                <Link href={`/projects/${t.projectId}/tasks/${t.id}`} className="font-medium hover:underline">
                  {t.name}
                </Link>
                {(t.fromCalendar || t.taskType === "BUG") && (
                  <span className="block text-xs text-gs-gray">
                    {t.fromCalendar ? "Urgent request · Content Calendar" : "Bug"}
                  </span>
                )}
              </td>
              <td className="whitespace-nowrap px-4 py-2.5">
                <ProjectLabel name={t.projectName} client={t.clientName} />
              </td>
              <td className="whitespace-nowrap px-4 py-2.5">
                {t.assignedToMe ? (
                  <span className="font-medium">You</span>
                ) : t.assigneeName ? (
                  <span className="text-gs-gray">{t.assigneeName}</span>
                ) : (
                  <span className="font-medium text-gs-red">Not Assigned</span>
                )}
              </td>
              <td className="whitespace-nowrap px-4 py-2.5">
                <TaskStatusChip status={t.status} label={statusLabel(t.status, t.taskType)} />
              </td>
              <td className="whitespace-nowrap px-4 py-2.5 text-gs-gray">
                {t.dueDate}
                {t.daysLate !== null && t.daysLate > 0 && (
                  <span className="ml-1 font-medium text-gs-red">
                    ({t.daysLate} day{t.daysLate === 1 ? "" : "s"} late)
                  </span>
                )}
                {t.daysLate === 0 && <span className="ml-1 font-medium text-amber-600">(today)</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
