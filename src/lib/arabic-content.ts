// Arabic content on Content Calendar posts. An outside team writes it, so the calendar tracks the request to them.
// The values mirror the ArabicContentStatus DB enum; a post with none (null) isn't Arabic. Pure, safe to import anywhere.

export const ARABIC_STATUSES = ["NOT_REQUESTED", "REQUESTED", "RECEIVED"] as const;
export type ArabicStatus = (typeof ARABIC_STATUSES)[number];

export const ARABIC_STATUS_LABEL: Record<ArabicStatus, string> = {
  NOT_REQUESTED: "Request not sent",
  REQUESTED: "Request sent",
  RECEIVED: "Content received",
};

export const ARABIC_STATUS_TONE: Record<ArabicStatus, string> = {
  NOT_REQUESTED: "border-gs-red/25 bg-gs-red/10 text-gs-red",
  REQUESTED: "border-amber-200 bg-amber-50 text-amber-800",
  RECEIVED: "border-green-200 bg-green-50 text-green-800",
};
