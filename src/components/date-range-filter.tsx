"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { TIME_LOG_PRESETS, timeLogPeriodLabel, timeLogRange, type TimeLogPeriod } from "@/lib/report-periods";

// The report date filter: one field that opens quick options (Today, Yesterday, This Week, Last Month...) next to a
// calendar where a range is picked with two clicks (start, then end; one day = the same day twice, or one click and
// Apply). It holds the choice in hidden `period`, `from` and `to` inputs and tells the enclosing AutoFilterForm to
// apply it (a "filterchange" event), so the URL and the server see the same fields as before.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const DAY_MS = 24 * 60 * 60 * 1000;
const TWO_MONTH_MIN_VIEWPORT = 768;

const pad = (n: number) => String(n).padStart(2, "0");
const toIso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

/** "2026-12-16" → "16/12/2026". */
function display(iso: string) {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}
function displayRange(from: string, to: string) {
  return from === to ? display(from) : `${display(from)} – ${display(to)}`;
}
/** The field's compact form: the year once when both days share it ("01/12 – 17/12/2026"). */
function displayRangeShort(from: string, to: string) {
  if (from === to || from.slice(0, 4) !== to.slice(0, 4)) return displayRange(from, to);
  return `${display(from).slice(0, 5)} – ${display(to)}`;
}

/** The 42 cells (Monday first) for month `m` (0-11) of year `y`; days outside the month are null. */
function monthCells(y: number, m: number): (string | null)[] {
  const first = Date.UTC(y, m, 1);
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(first + (i - lead) * DAY_MS);
    return d.getUTCMonth() === m ? toIso(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) : null;
  });
}

const addMonths = (v: { y: number; m: number }, delta: number) => {
  const t = v.y * 12 + v.m + delta;
  return { y: Math.floor(t / 12), m: ((t % 12) + 12) % 12 };
};

type Applied = { period: TimeLogPeriod; from: string; to: string };
type Layout = { top?: number; bottom?: number; left: number; width: number; maxHeight: number; two: boolean };

export function DateRangeFilter({
  period,
  from,
  to,
  today,
  label = "Date",
}: {
  period: TimeLogPeriod;
  from: string;
  to: string;
  /** Today in the viewer's own timezone (YYYY-MM-DD), the same day the server counts from. */
  today: string;
  label?: string;
}) {
  const [applied, setApplied] = useState<Applied>({ period, from, to });
  const range = timeLogRange(applied.period, today, applied.from, applied.to);

  const [open, setOpen] = useState(false);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [draft, setDraft] = useState<{ start: string | null; end: string | null }>({ start: null, end: null });
  const [hover, setHover] = useState<string | null>(null);
  const [view, setView] = useState({ y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) - 1 });

  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);

  const close = useCallback((refocus = true) => {
    setOpen(false);
    setHover(null);
    if (refocus) triggerRef.current?.focus();
  }, []);

  function openPopup() {
    const anchor = triggerRef.current?.getBoundingClientRect();
    if (!anchor) return;
    const two = window.innerWidth >= TWO_MONTH_MIN_VIEWPORT;
    const width = two ? 724 : Math.min(340, window.innerWidth - 16);
    const height = two ? 410 : 560;
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8));
    // Below the field unless there's more room above; capped to the room there (it scrolls inside on a short screen,
    // so Apply is always reachable).
    const below = window.innerHeight - anchor.bottom - 14;
    const above = anchor.top - 14;
    setLayout(
      below < height && above > below
        ? { bottom: window.innerHeight - anchor.top + 6, left, width, maxHeight: above, two }
        : { top: anchor.bottom + 6, left, width, maxHeight: below, two },
    );
    setDraft({ start: range.from, end: range.to });
    // Open on the month the current range ends in (the right-hand month when two are shown).
    setView({ y: Number(range.to.slice(0, 4)), m: Number(range.to.slice(5, 7)) - 1 });
    setOpen(true);
  }

  /** Store the choice in the hidden inputs, then ask the filter form to apply it. */
  function apply(next: Applied) {
    flushSync(() => {
      setApplied(next);
      setOpen(false);
      setHover(null);
    });
    triggerRef.current?.focus();
    wrapRef.current?.dispatchEvent(new Event("filterchange", { bubbles: true }));
  }

  function pickDay(day: string) {
    if (!draft.start || draft.end) setDraft({ start: day, end: null });
    else setDraft(day < draft.start ? { start: day, end: draft.start } : { start: draft.start, end: day });
  }

  // Outside click, page scroll and resize close the popup (it is positioned against the viewport), like DateInput.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const n = e.target as Node;
      if (popupRef.current?.contains(n) || triggerRef.current?.contains(n)) return;
      close(false);
    };
    const onScroll = (e: Event) => {
      if (popupRef.current?.contains(e.target as Node)) return;
      close(false);
    };
    const onResize = () => close(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open, close]);

  // Keyboard focus starts on the current quick option, so the popup works without a mouse.
  useEffect(() => {
    if (!open) return;
    const root = popupRef.current;
    (root?.querySelector<HTMLElement>("[data-active='true']") ?? root?.querySelector<HTMLElement>("[data-preset]"))?.focus();
  }, [open]);

  const isPreset = applied.period !== "custom";
  const thisMonth = { y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) - 1 };
  const atLatestMonth = view.y * 12 + view.m >= thisMonth.y * 12 + thisMonth.m;
  const months = layout?.two ? [addMonths(view, -1), view] : [view];

  // The range drawn on the calendar: the picked start/end, or start → hovered day while choosing the end.
  const lo = draft.start && !draft.end && hover ? (hover < draft.start ? hover : draft.start) : draft.start;
  const hi = draft.start && !draft.end && hover ? (hover < draft.start ? draft.start : hover) : (draft.end ?? draft.start);

  const navBtn =
    "flex h-8 w-8 items-center justify-center rounded-lg text-gs-gray transition-colors hover:bg-gs-light hover:text-gs-black focus-visible:outline-2 focus-visible:outline-gs-red disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent";

  const presetList = (
    <div className={layout?.two ? "flex w-44 shrink-0 flex-col gap-0.5 border-r border-gs-gray/10 p-2" : "flex flex-wrap gap-1.5 border-b border-gs-gray/10 p-2.5"}>
      {TIME_LOG_PRESETS.map((p) => {
        const active = applied.period === p.value;
        return (
          <button
            key={p.value}
            type="button"
            data-preset
            data-active={active}
            onClick={() => apply({ period: p.value, from: "", to: "" })}
            className={`rounded-lg text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-gs-red ${
              layout?.two ? "px-3 py-2" : "border border-gs-gray/20 px-2.5 py-1"
            } ${active ? "bg-gs-red/10 font-semibold text-gs-red" : "text-gs-black/80 hover:bg-gs-light hover:text-gs-black"}`}
          >
            {p.label}
          </button>
        );
      })}
    </div>
  );

  const summary = draft.start
    ? draft.end
      ? displayRange(draft.start, draft.end)
      : `${display(draft.start)} – pick an end date, or Apply for this day only`
    : "Pick a start date";

  return (
    <div ref={wrapRef} className="relative">
      <input type="hidden" name="period" value={applied.period} />
      <input type="hidden" name="from" value={isPreset ? "" : range.from} />
      <input type="hidden" name="to" value={isPreset ? "" : range.to} />

      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? close() : openPopup())}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${isPreset ? `${timeLogPeriodLabel(applied.period)}, ` : ""}${displayRange(range.from, range.to)}`}
        className="field field-sm flex w-full items-center gap-2 text-left"
      >
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-4.5 w-4.5 shrink-0 text-gs-gray" aria-hidden>
          <rect x="3" y="4.5" width="14" height="12.5" rx="2" />
          <path d="M3 8.5h14M7 2.8v3M13 2.8v3" />
        </svg>
        <span className="min-w-0 flex-1 truncate">
          {isPreset && <span className="font-medium">{timeLogPeriodLabel(applied.period)}</span>}
          {isPreset && <span className="text-gs-gray"> · </span>}
          <span className={isPreset ? "text-gs-gray" : "font-medium"}>{displayRangeShort(range.from, range.to)}</span>
        </span>
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-gs-gray" aria-hidden>
          <path d="M6 8l4 4 4-4" />
        </svg>
      </button>

      {open &&
        layout &&
        createPortal(
          <div
            ref={popupRef}
            role="dialog"
            aria-label="Choose a date range"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                close();
              }
            }}
            style={{ position: "fixed", top: layout.top, bottom: layout.bottom, left: layout.left, width: layout.width, maxHeight: layout.maxHeight, overflowY: "auto" }}
            className={`anim-pop z-100 rounded-xl border border-gs-gray/15 bg-white shadow-xl outline-none ${layout.two ? "flex" : ""}`}
          >
            {presetList}

            <div className="min-w-0 flex-1 p-3">
              <div className="flex items-center justify-between gap-2">
                <button type="button" onClick={() => setView((v) => addMonths(v, -1))} aria-label="Previous month" className={navBtn}>
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                    <path d="M12 5l-5 5 5 5" />
                  </svg>
                </button>
                <div className={`grid flex-1 text-center text-sm font-semibold text-gs-black ${layout.two ? "grid-cols-2" : "grid-cols-1"}`}>
                  {months.map((mo) => (
                    <span key={`${mo.y}-${mo.m}`}>
                      {MONTHS[mo.m]} {mo.y}
                    </span>
                  ))}
                </div>
                <button type="button" onClick={() => setView((v) => addMonths(v, 1))} disabled={atLatestMonth} aria-label="Next month" className={navBtn}>
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                    <path d="M8 5l5 5-5 5" />
                  </svg>
                </button>
              </div>

              <div className={`mt-2 grid gap-5 ${layout.two ? "grid-cols-2" : "grid-cols-1"}`} onMouseLeave={() => setHover(null)}>
                {months.map((mo) => (
                  <div key={`${mo.y}-${mo.m}`}>
                    <div className="grid grid-cols-7 text-center text-[11px] font-semibold uppercase tracking-wide text-gs-gray/80">
                      {WEEKDAYS.map((w) => (
                        <div key={w} className="py-1.5">{w}</div>
                      ))}
                    </div>
                    <div className="grid grid-cols-7 gap-y-0.5">
                      {monthCells(mo.y, mo.m).map((day, i) => {
                        if (!day) return <div key={`blank-${i}`} className="h-9" />;
                        const future = day > today;
                        const isStart = day === lo;
                        const isEnd = day === hi;
                        const inBand = !!lo && !!hi && day > lo && day < hi;
                        const ends = isStart || isEnd;
                        return (
                          <div
                            key={day}
                            className={`flex h-9 items-center justify-center ${
                              inBand ? "bg-gs-red/10" : ""
                            } ${isStart && hi && hi !== lo ? "rounded-l-full bg-gs-red/10" : ""} ${isEnd && lo && hi !== lo ? "rounded-r-full bg-gs-red/10" : ""}`}
                          >
                            <button
                              type="button"
                              disabled={future}
                              aria-label={display(day)}
                              aria-pressed={ends}
                              onClick={() => pickDay(day)}
                              onMouseEnter={() => setHover(day)}
                              onFocus={() => setHover(day)}
                              className={`flex h-9 w-9 items-center justify-center rounded-full text-sm tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-gs-red ${
                                ends
                                  ? "bg-gs-red font-semibold text-white shadow-sm"
                                  : future
                                    ? "cursor-not-allowed text-gs-gray/30"
                                    : day === today
                                      ? "font-semibold text-gs-red ring-1 ring-gs-red/50 hover:bg-gs-red/10"
                                      : "text-gs-black hover:bg-gs-light"
                              }`}
                            >
                              {Number(day.slice(8, 10))}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-gs-gray/10 pt-3">
                <p className="min-w-0 text-sm text-gs-gray" aria-live="polite">{summary}</p>
                <div className="ml-auto flex items-center gap-2">
                  <button type="button" onClick={() => close()} className="btn btn-secondary btn-sm">
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!draft.start}
                    onClick={() => draft.start && apply({ period: "custom", from: draft.start, to: draft.end ?? draft.start })}
                    className="btn btn-primary btn-sm"
                  >
                    Apply
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
