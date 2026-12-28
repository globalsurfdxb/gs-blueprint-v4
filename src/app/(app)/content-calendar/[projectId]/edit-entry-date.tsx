"use client";

import { DateInput } from "@/components/date-input";
import { useState } from "react";
import { formatDate, addWorkingDays } from "@/lib/format";
import { ActionForm } from "@/components/action-form";

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/** The browser's own calendar day plus N working days, as YYYY-MM-DD. 0 is today, the earliest Publish Date allowed;
 * the entry's lead time gives the recommended earliest date (a closer one only shows a warning). */
function workingDaysFromToday(days: number) {
  const now = new Date();
  const d = addWorkingDays(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())), days);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function EditEntryDate({
  publishDateIso,
  leadDays,
  editable,
  action,
}: {
  publishDateIso: string; // yyyy-mm-dd
  leadDays: number;
  editable: boolean;
  action: (formData: FormData) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(publishDateIso);

  if (!editable) return <span>{formatDate(publishDateIso)}</span>;

  if (!editing) {
    return (
      <span className="flex items-center gap-2">
        {formatDate(publishDateIso)}
        <button
          type="button"
          onClick={() => {
            setDate(publishDateIso);
            setEditing(true);
          }}
          className="text-xs font-medium text-gs-red hover:underline"
        >
          Edit
        </button>
      </span>
    );
  }

  return (
    <ActionForm action={action} className="flex flex-wrap items-center gap-2">
      <DateInput
        name="publishDate"
        required
        value={date}
        onValueChange={setDate}
        min={workingDaysFromToday(0)}
        className="field field-sm"
      />
      <button
        type="submit"
        className="btn btn-primary"
      >
        Save
      </button>
      <button
        type="button"
        onClick={() => setEditing(false)}
        className="btn btn-secondary"
      >
        Cancel
      </button>
      {date !== "" && date !== publishDateIso && date < workingDaysFromToday(leadDays) && (
        <span className="basis-full whitespace-normal text-xs font-medium text-gs-red">
          {`Short notice: this post normally needs ${leadDays} working days. You can still save.`}
        </span>
      )}
    </ActionForm>
  );
}
