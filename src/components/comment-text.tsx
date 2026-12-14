import { Fragment } from "react";
import { linkify } from "@/components/linkified-text";
import { parseMentions } from "@/lib/mention-format";

/**
 * A comment's text: web addresses are clickable (as in LinkifiedText) and @mentions show as a highlighted "@Name",
 * with the viewer's own mentions picked out more strongly so they can spot where they were tagged. Line breaks are
 * kept, and long words wrap inside the box.
 */
export function CommentText({ text, viewerId, className = "" }: { text: string; viewerId?: string; className?: string }) {
  return (
    <span className={`block min-w-0 whitespace-pre-wrap wrap-anywhere ${className}`}>
      {parseMentions(text).map((s, i) =>
        s.type === "mention" ? (
          <span
            key={i}
            title={s.id === viewerId ? "You were mentioned" : undefined}
            className={`rounded px-1 font-medium ${s.id === viewerId ? "bg-gs-red/15 text-gs-red" : "bg-sky-50 text-sky-700"}`}
          >
            @{s.name}
          </span>
        ) : (
          <Fragment key={i}>{linkify(s.text, `${i}-`)}</Fragment>
        ),
      )}
    </span>
  );
}
