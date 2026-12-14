"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isFailure, type ActionFailure } from "@/lib/action-result";
import { encodeMentions, toEditable, type Mention, type MentionCandidate } from "@/lib/mention-format";

// The text just before the caret, when it ends in an @mention being typed: "@" at the start of a word, then up to two
// words of a name ("@fai", "@Faisal Ah").
const TRIGGER = /(^|[^\p{L}\p{N}_])@([\p{L}\p{N}._'-]{0,30}(?: [\p{L}\p{N}._'-]{0,30})?)$/u;
const MAX_SHOWN = 8;

type Trigger = { start: number; query: string };
type Pos = { top?: number; bottom?: number; left: number; width: number };

/**
 * A comment box where typing "@" lists the people who can be tagged (loaded on first use from `loadCandidates`) and
 * picking one inserts "@Name". People see plain "@Name" while typing; what the form receives is the stored mention
 * form (see mention-format.ts): through a hidden input called `name`, and through `onEncodedChange`. A name typed out
 * in full counts too, once the list has loaded. Arrow keys move through the list, Enter or Tab picks, Esc closes it.
 * To clear the box, remount it (change its `key`).
 */
export function MentionTextarea({
  name,
  defaultValue = "",
  onEncodedChange,
  loadCandidates,
  className = "",
  ...textareaProps
}: {
  /** Name of the hidden input that carries the text with its mentions, for a form. */
  name?: string;
  /** Stored text to start from (editing a comment). */
  defaultValue?: string;
  onEncodedChange?: (encoded: string) => void;
  loadCandidates: () => Promise<MentionCandidate[] | ActionFailure>;
  className?: string;
  rows?: number;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  "aria-label"?: string;
}) {
  const initial = useMemo(() => toEditable(defaultValue), [defaultValue]);
  const [plain, setPlain] = useState(initial.plain);
  const [picked, setPicked] = useState<Mention[]>(initial.mentions);
  const [candidates, setCandidates] = useState<MentionCandidate[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<Pos | null>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const loading = useRef(false);
  const listId = useId();

  // Picked people first, so they win over a namesake found in the list.
  const encoded = useMemo(() => encodeMentions(plain, [...picked, ...(candidates ?? [])]), [plain, picked, candidates]);
  const onEncodedRef = useRef(onEncodedChange);
  useLayoutEffect(() => {
    onEncodedRef.current = onEncodedChange;
  });
  useEffect(() => {
    onEncodedRef.current?.(encoded);
  }, [encoded]);

  const ensureCandidates = useCallback(() => {
    if (candidates !== null || loading.current) return;
    loading.current = true;
    loadCandidates()
      .then((res) => {
        if (isFailure(res)) {
          setLoadError(true);
          setCandidates([]);
        } else {
          setCandidates(res);
        }
      })
      .catch(() => {
        setLoadError(true);
        setCandidates([]);
      })
      .finally(() => {
        loading.current = false;
      });
  }, [candidates, loadCandidates]);

  const matches = useMemo(() => {
    if (!trigger || !candidates) return [];
    const q = trigger.query.trim().toLowerCase();
    const scored = candidates
      .map((c) => {
        const n = c.name.toLowerCase();
        const rank = !q ? 1 : n.startsWith(q) ? 0 : n.split(/\s+/).some((w) => w.startsWith(q)) ? 1 : n.includes(q) ? 2 : -1;
        return { c, rank };
      })
      .filter((x) => x.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.c.name.localeCompare(b.c.name));
    return scored.slice(0, MAX_SHOWN).map((x) => x.c);
  }, [trigger, candidates]);

  // A two-word query with nothing matching is ordinary text after all ("@Faisal thanks"): stop offering names.
  const open = trigger !== null && !(candidates !== null && matches.length === 0 && /\s/.test(trigger.query));

  const place = useCallback(() => {
    const box = boxRef.current;
    if (!box) return;
    const r = box.getBoundingClientRect();
    const width = Math.min(r.width, 320);
    const below = window.innerHeight - r.bottom;
    setPos(below < 260 && r.top > below ? { bottom: window.innerHeight - r.top + 4, left: r.left, width } : { top: r.bottom + 4, left: r.left, width });
  }, []);

  // Work out from the caret whether a mention is being typed.
  const readTrigger = useCallback(
    (value: string, caret: number | null) => {
      if (caret === null) return setTrigger(null);
      const m = TRIGGER.exec(value.slice(0, caret));
      if (!m) return setTrigger(null);
      const next = { start: caret - m[2].length - 1, query: m[2] };
      // A new mention starts at the top of the list; refining the same one keeps the highlighted row.
      if (!trigger || trigger.start !== next.start) setActive(0);
      setTrigger(next);
      ensureCandidates();
      place();
    },
    [trigger, ensureCandidates, place],
  );

  function pick(c: Mention) {
    const box = boxRef.current;
    if (!box || !trigger) return;
    const caret = box.selectionStart ?? plain.length;
    const insert = `@${c.name} `;
    const next = plain.slice(0, trigger.start) + insert + plain.slice(caret);
    setPlain(next);
    setPicked((prev) => (prev.some((p) => p.id === c.id) ? prev : [...prev, { id: c.id, name: c.name }]));
    setTrigger(null);
    const at = trigger.start + insert.length;
    requestAnimationFrame(() => {
      box.focus();
      box.setSelectionRange(at, at);
    });
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (!open || e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      // Close the list only; don't let it also close the drawer or dialog around the box.
      e.preventDefault();
      e.stopPropagation();
      setTrigger(null);
      return;
    }
    if (matches.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      pick(matches[Math.min(active, matches.length - 1)]);
    }
  }

  // While the list is open: a click elsewhere closes it, and it follows the box when the page scrolls or resizes.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const n = e.target as Node;
      if (popupRef.current?.contains(n) || boxRef.current?.contains(n)) return;
      setTrigger(null);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  return (
    <>
      <textarea
        {...textareaProps}
        ref={boxRef}
        value={plain}
        onChange={(e) => {
          setPlain(e.target.value);
          readTrigger(e.target.value, e.target.selectionStart);
        }}
        onKeyDown={onKeyDown}
        onKeyUp={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") {
            readTrigger(e.currentTarget.value, e.currentTarget.selectionStart);
          }
        }}
        onClick={(e) => readTrigger(e.currentTarget.value, e.currentTarget.selectionStart)}
        onBlur={() => {
          // Let a click on the list land before it closes.
          window.setTimeout(() => {
            if (document.activeElement !== boxRef.current) setTrigger(null);
          }, 150);
        }}
        role="combobox"
        aria-controls={listId}
        aria-expanded={open}
        aria-autocomplete="list"
        className={className}
      />
      {name && <input type="hidden" name={name} value={encoded} />}

      {open &&
        pos &&
        createPortal(
          <div
            ref={popupRef}
            id={listId}
            role="listbox"
            style={{ position: "fixed", top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width }}
            className="anim-pop z-[100] overflow-hidden rounded-lg border border-gs-gray/20 bg-white py-1 shadow-xl"
          >
            {candidates === null ? (
              <p className="px-3 py-2 text-xs text-gs-gray">Loading people…</p>
            ) : loadError ? (
              <p className="px-3 py-2 text-xs text-gs-gray">Couldn&apos;t load people. Try again later.</p>
            ) : matches.length === 0 ? (
              <p className="px-3 py-2 text-xs text-gs-gray">
                {candidates.length === 0 ? "No one else can open this task." : "No one with access to this task matches."}
              </p>
            ) : (
              matches.map((c, i) => (
                <button
                  key={c.id}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  // Keep the focus (and caret) in the box.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(c)}
                  className={`flex w-full flex-col items-start px-3 py-1.5 text-left ${i === active ? "bg-gs-light" : ""}`}
                >
                  <span className="text-sm font-medium text-gs-black">{c.name}</span>
                  {c.detail && <span className="text-[11px] text-gs-gray">{c.detail}</span>}
                </button>
              ))
            )}
            <p className="border-t border-gs-gray/10 px-3 pt-1.5 pb-1 text-[10px] text-gs-gray">
              Only people who can open this task can be tagged.
            </p>
          </div>,
          document.body,
        )}
    </>
  );
}
