"use client";

import { DateInput } from "@/components/date-input";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { formatDate } from "@/lib/format";
import { Select } from "@/components/select";
import { WORKFLOW_HINT, WORKFLOW_LABEL, requiredLeadDays, type CalendarWorkflowKey } from "@/lib/calendar-workflow";

type ContentType = { id: string; name: string; contentLeadTimeDays: number; designLeadTimeDays: number };
type WorkflowOption = { value: CalendarWorkflowKey; available: boolean; reason?: string };

/** Today in the browser's own local calendar day — good enough for a client-side min-date
 * hint; the server re-validates against the Social Media Lead's own location (see
 * createCalendarEntry), which is the authoritative check. */
function todayString() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

// Lead times are counted in working days (Mon–Fri) — weekends aren't production days — so the
// earliest selectable Publish Date steps forward skipping Sat/Sun. Client-side hint only; the
// server re-validates the same way (subtractWorkingDays in the content-calendar action).
function addWorkingDaysToDateString(dateString: string, days: number) {
  const d = new Date(`${dateString}T00:00:00`);
  let remaining = Math.max(0, days);
  while (remaining > 0) {
    d.setDate(d.getDate() + 1);
    const day = d.getDay(); // 0 = Sun, 6 = Sat
    if (day !== 0 && day !== 6) remaining -= 1;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function AddEntryForm({
  contentTypes,
  workflows,
  action,
}: {
  contentTypes: ContentType[];
  /** How the post can be produced on this project — each needs its team(s) attached. */
  workflows: WorkflowOption[];
  action: (formData: FormData) => void;
}) {
  const [contentTypeId, setContentTypeId] = useState("");
  const [publishDate, setPublishDate] = useState("");
  const [workflow, setWorkflow] = useState<CalendarWorkflowKey | "">(
    () => workflows.find((w) => w.available)?.value ?? "",
  );

  if (contentTypes.length === 0) {
    return (
      <p className="text-sm text-gs-gray">
        No Content Types exist yet — ask an Admin to add one under Admin &gt; Content Types.
      </p>
    );
  }

  const selectedContentType = contentTypes.find((ct) => ct.id === contentTypeId) ?? null;
  // The earliest Publish Date leaves enough working days for every team that starts now (see requiredLeadDays).
  const leadDaysFor = (ct: ContentType, w: CalendarWorkflowKey | "") => (w ? requiredLeadDays(w, ct) : ct.contentLeadTimeDays);
  const leadDays = selectedContentType ? leadDaysFor(selectedContentType, workflow) : 0;
  const minPublishDate = selectedContentType ? addWorkingDaysToDateString(todayString(), leadDays) : undefined;
  // Clear a chosen date that a new Content Type / workflow no longer allows.
  const dropDateIfTooSoon = (ct: ContentType | null, w: CalendarWorkflowKey | "") => {
    if (!ct || !publishDate) return;
    if (publishDate < addWorkingDaysToDateString(todayString(), leadDaysFor(ct, w))) setPublishDate("");
  };

  return (
    <ActionForm action={action} successMessage="Calendar entry added." className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Workflow</legend>
        <div className="flex flex-col gap-1.5">
          {workflows.map((w) => (
            <label
              key={w.value}
              className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors ${
                !w.available
                  ? "cursor-not-allowed border-gs-gray/10 opacity-55"
                  : workflow === w.value
                    ? "cursor-pointer border-gs-red/50 bg-gs-red/[0.04]"
                    : "cursor-pointer border-gs-gray/15 hover:bg-gs-light/60"
              }`}
            >
              <input
                type="radio"
                name="workflow"
                value={w.value}
                required
                disabled={!w.available}
                checked={workflow === w.value}
                onChange={() => {
                  setWorkflow(w.value);
                  dropDateIfTooSoon(selectedContentType, w.value);
                }}
                className="mt-0.5 h-4 w-4 accent-gs-red"
              />
              <span className="min-w-0">
                <span className="block font-medium">{WORKFLOW_LABEL[w.value]}</span>
                <span className="block text-xs text-gs-gray">{w.available ? WORKFLOW_HINT[w.value] : w.reason}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-1 gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="publishDate" className="text-sm font-medium">Publish Date</label>
          <DateInput
            id="publishDate"
            name="publishDate"
            required
            min={minPublishDate}
            value={publishDate}
            onValueChange={(v) => setPublishDate(v)}
            className="field"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="contentTypeId" className="text-sm font-medium">Content Type</label>
          <Select
            id="contentTypeId"
            name="contentTypeId"
            required
            value={contentTypeId}
            onChange={(e) => {
              setContentTypeId(e.target.value);
              dropDateIfTooSoon(contentTypes.find((ct) => ct.id === e.target.value) ?? null, workflow);
            }}
            className="field"
          >
            <option value="" disabled>Select a Content Type</option>
            {contentTypes.map((ct) => (
              <option key={ct.id} value={ct.id}>{ct.name}</option>
            ))}
          </Select>
        </div>
      </div>
      {selectedContentType && (
        <p className="text-xs text-gs-gray">
          &quot;{selectedContentType.name}&quot;{workflow ? ` (${WORKFLOW_LABEL[workflow]})` : ""} needs at least {leadDays}{" "}
          working days before Publish Date — earliest selectable is{" "}
          <span className="font-medium text-gs-black">{formatDate(minPublishDate!)}</span>.
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="title" className="text-sm font-medium">Topic/Title</label>
        <input
          id="title"
          name="title"
          required
          className="field"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="description" className="text-sm font-medium">Description</label>
        <textarea
          id="description"
          name="description"
          rows={4}
          placeholder="Brief for the team: what the post should say, links or references."
          className="field min-h-24 resize-y"
        />
      </div>
      <SubmitButton
        pendingLabel="Adding…"
        className="btn btn-primary min-w-40 self-start"
      >
        Add Entry
      </SubmitButton>
    </ActionForm>
  );
}
