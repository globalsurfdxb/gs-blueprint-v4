import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getUrgentTasks } from "@/lib/urgent-tasks";
import { PageHeader } from "@/components/page-header";
import { SectionCard } from "@/components/dashboard-ui";
import { UrgentTaskTable } from "@/components/urgent-task-table";

/**
 * Urgent — every open task marked Urgent that this person should be watching: their own, their team's (a
 * Lead's groups) and, for Admin / Cluster Heads, everything in their dashboard scope. Reached from the
 * sidebar's "Urgent" item (which shows the same count) and from the dashboards' Urgent card.
 */
export default async function UrgentTasksPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const tasks = await getUrgentTasks(user);
  const mine = tasks.filter((t) => t.assignedToMe);
  const others = tasks.filter((t) => !t.assignedToMe);
  const overdue = tasks.filter((t) => t.daysLate !== null && t.daysLate > 0).length;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Urgent Tasks"
        description={
          tasks.length === 0
            ? "Nothing marked Urgent needs attention right now."
            : `${tasks.length} open urgent ${tasks.length === 1 ? "task" : "tasks"}${
                overdue > 0 ? `, ${overdue} overdue` : ""
              }. Earliest due date first.`
        }
      />

      <SectionCard title="Assigned to You" count={mine.length}>
        <UrgentTaskTable tasks={mine} emptyText="No urgent tasks assigned to you." />
      </SectionCard>

      {others.length > 0 && (
        <SectionCard title="Others You're Following" count={others.length}>
          <UrgentTaskTable tasks={others} emptyText="No other urgent tasks in your scope." />
        </SectionCard>
      )}
    </div>
  );
}
