// Content Calendar workflows — how a calendar entry's production runs. Pure data and helpers, safe to import from
// client components (the Add entry form) as well as server code. The values mirror the CalendarWorkflow DB enum.
//
//  - CONTENT_THEN_DESIGN: the original chain. A Content task first; once the Social Media Lead approves it, a Design
//    task is created from it (approveCalendarHandoffToDesign), and Design gets final approval.
//  - CONTENT_AND_DESIGN: both teams start at once on the same post — a Content task and a Design task, linked as a pair.
//    The Social Media Lead approves each half; the entry is done when both are approved.
//  - DESIGN_ONLY: no Content work — a single Design task, approved by the Social Media Lead at the end.
// Urgent calendar tasks (Task.isUrgent) are separate and carry no workflow.

import { subtractWorkingDays } from "@/lib/format";

export const CALENDAR_WORKFLOWS = ["CONTENT_THEN_DESIGN", "CONTENT_AND_DESIGN", "DESIGN_ONLY"] as const;
export type CalendarWorkflowKey = (typeof CALENDAR_WORKFLOWS)[number];

export const WORKFLOW_LABEL: Record<CalendarWorkflowKey, string> = {
  CONTENT_THEN_DESIGN: "Content → Design",
  CONTENT_AND_DESIGN: "Content + Design",
  DESIGN_ONLY: "Design only",
};

/** One-line explanation for the Add entry form. */
export const WORKFLOW_HINT: Record<CalendarWorkflowKey, string> = {
  CONTENT_THEN_DESIGN: "Content writes first; once you approve it, it goes to Design.",
  CONTENT_AND_DESIGN: "Content and Design start on the post at the same time.",
  DESIGN_ONLY: "Only the Design team works on it — no Content task.",
};

/** A calendar task's workflow. Entries created before workflows existed have none and ran the original chain. */
export function workflowOf(task: { calendarWorkflow: string | null }): CalendarWorkflowKey {
  return (CALENDAR_WORKFLOWS as readonly string[]).includes(task.calendarWorkflow ?? "")
    ? (task.calendarWorkflow as CalendarWorkflowKey)
    : "CONTENT_THEN_DESIGN";
}

/** Does this workflow give the Content team a task when the entry is added? */
export function startsContent(workflow: CalendarWorkflowKey) {
  return workflow !== "DESIGN_ONLY";
}

/** Does this workflow give the Design team a task when the entry is added? (The original chain creates Design's task
 * later, on the Social Media Lead's approval.) */
export function startsDesign(workflow: CalendarWorkflowKey) {
  return workflow !== "CONTENT_THEN_DESIGN";
}

/**
 * Working days a Publish Date would normally leave for this workflow: the longest lead time among the teams that start
 * work when the entry is added. Guidance only: a closer Publish Date is allowed, with a short-notice warning on the form.
 */
export function requiredLeadDays(
  workflow: CalendarWorkflowKey,
  contentType: { contentLeadTimeDays: number; designLeadTimeDays: number },
): number {
  const days: number[] = [];
  if (startsContent(workflow)) days.push(contentType.contentLeadTimeDays);
  if (startsDesign(workflow)) days.push(contentType.designLeadTimeDays);
  return Math.max(0, ...days);
}

/**
 * A calendar task's Due Date: its team's lead time (working days) before the Publish Date, but never earlier than today,
 * so a short-notice post doesn't start out overdue. `today` is the acting user's local day (YYYY-MM-DD).
 */
export function calendarDueDate(publishDate: Date, leadDays: number, today: string): Date {
  const due = subtractWorkingDays(publishDate, leadDays);
  return due.toISOString().slice(0, 10) < today ? new Date(`${today}T00:00:00Z`) : due;
}
