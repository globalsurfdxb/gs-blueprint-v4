"use client";

import { useOptimistic, useTransition } from "react";
import { Select } from "@/components/select";
import { useToast } from "@/components/toast";
import { isFailure, readableError } from "@/lib/action-result";
import { ARABIC_STATUSES, ARABIC_STATUS_LABEL, ARABIC_STATUS_TONE, type ArabicStatus } from "@/lib/arabic-content";

/** Where a post's Arabic content stands with the outside team. A post that isn't Arabic just offers to mark it. */
export function ArabicStatusControl({
  status,
  title,
  action,
}: {
  status: ArabicStatus | null;
  /** The post's topic, for the control's screen-reader name. */
  title: string;
  action: (status: ArabicStatus | null) => Promise<unknown>;
}) {
  const { addToast } = useToast();
  const [pending, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(status);

  const save = (next: ArabicStatus | null) =>
    startTransition(async () => {
      setShown(next);
      try {
        const result = await action(next);
        if (isFailure(result)) addToast(result.error, "error");
        else addToast(next ? `Arabic content: ${ARABIC_STATUS_LABEL[next].toLowerCase()}.` : "Marked as not Arabic.");
      } catch (err) {
        addToast(readableError(err), "error");
      }
    });

  if (shown === null) {
    return (
      <button
        type="button"
        disabled={pending}
        onClick={() => save("NOT_REQUESTED")}
        aria-label={`Mark "${title}" as Arabic`}
        className="text-xs text-gs-gray hover:text-gs-black hover:underline"
      >
        Mark as Arabic
      </button>
    );
  }
  return (
    <Select
      aria-label={`Arabic content status for "${title}"`}
      value={shown}
      disabled={pending}
      onChange={(e) => save((e.target.value || null) as ArabicStatus | null)}
      className={`w-42 rounded-lg border px-2.5 py-1 text-xs font-medium ${ARABIC_STATUS_TONE[shown]}`}
    >
      {ARABIC_STATUSES.map((s) => (
        <option key={s} value={s}>{ARABIC_STATUS_LABEL[s]}</option>
      ))}
      <option value="">Not Arabic</option>
    </Select>
  );
}
