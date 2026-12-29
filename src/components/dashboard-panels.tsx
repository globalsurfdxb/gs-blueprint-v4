import Link from "next/link";
import { EmptyState, TILE_ICONS, type TileIcon } from "@/components/dashboard-ui";
import type { DashTask } from "@/lib/dashboard";

// The visual pieces of the Super Admin / Manager / Cluster Head dashboard and the Lead's "My Team" dashboard: rings, bars and
// list rows in place of tables. Presentational only; every figure comes from lib/dashboard and lib/lead-dashboard.

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

/** Initials in a circle; a dashed red one when nobody is assigned. Decorative: the name is always written beside it. */
export function Avatar({ name }: { name: string | null }) {
  return (
    <span
      aria-hidden
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
        name ? "bg-gs-light text-gs-black/80" : "border border-dashed border-gs-red/50 text-gs-red"
      }`}
    >
      {name ? initials(name) : "?"}
    </span>
  );
}

const RADIUS = 17;
/** The point on the ring at a percentage of the way round, clockwise from the top. */
const pointAt = (pct: number) => {
  const angle = (pct / 100) * 2 * Math.PI;
  return `${20 + RADIUS * Math.sin(angle)} ${20 - RADIUS * Math.cos(angle)}`;
};
const arc = (from: number, to: number) =>
  to - from >= 100
    ? `M${pointAt(0)}A${RADIUS} ${RADIUS} 0 1 1 ${pointAt(50)}A${RADIUS} ${RADIUS} 0 1 1 ${pointAt(100)}`
    : `M${pointAt(from)}A${RADIUS} ${RADIUS} 0 ${to - from > 50 ? 1 : 0} 1 ${pointAt(to)}`;

/**
 * A ring split into parts, with whatever should sit in the middle. A part with an `href` opens it. The parts are also
 * written out next to the ring by the caller, with the same links, so the ring itself is skipped by keyboards and screen
 * readers. A link in the middle needs `pointer-events-auto`.
 */
export function Ring({
  parts,
  size,
  children,
}: {
  parts: { key: string; value: number; color: string; label: string; href?: string }[];
  size: number;
  children: React.ReactNode;
}) {
  const shown = parts.filter((p) => p.value > 0);
  const total = shown.reduce((n, p) => n + p.value, 0);
  const gap = shown.length > 1 ? 2 : 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg aria-hidden viewBox="0 0 40 40" fill="none" className="h-full w-full overflow-visible">
        <circle cx="20" cy="20" r={RADIUS} stroke="currentColor" strokeWidth="4" className="text-gs-gray/10" />
        {shown.map((p, i) => {
          const from = (shown.slice(0, i).reduce((n, q) => n + q.value, 0) / total) * 100 + gap / 2;
          const d = arc(from, from + Math.max(1, (p.value / total) * 100 - gap));
          const part = (
            <>
              <title>{`${p.label}: ${p.value}`}</title>
              <path d={d} stroke="currentColor" strokeWidth="4" className={`${p.color} ${p.href ? "transition-[stroke-width] group-hover:[stroke-width:5.5]" : ""}`} />
              {/* A wider, invisible stroke, so a thin ring is easy to hit. */}
              <path d={d} stroke="transparent" strokeWidth="8" />
            </>
          );
          return p.href ? (
            <Link key={p.key} href={p.href} tabIndex={-1} className="group outline-none">
              {part}
            </Link>
          ) : (
            <g key={p.key}>{part}</g>
          );
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">{children}</div>
    </div>
  );
}

/** One entry beside a ring: its colour, count and name, opening the same list as its part of the ring. */
export function LegendItem({ dot, value, label, href }: { dot: string; value: number; label: string; href?: string }) {
  const body = (
    <>
      <span aria-hidden className={`h-2 w-2 rounded-full ${dot}`} />
      <span className="font-semibold text-gs-black">{value}</span>
      {label}
    </>
  );
  const cls = "inline-flex items-center gap-1.5";
  return (
    <li>
      {href && value > 0 ? (
        <Link href={href} className={`${cls} underline-offset-2 hover:text-gs-black hover:underline`}>
          {body}
        </Link>
      ) : (
        <span className={cls}>{body}</span>
      )}
    </li>
  );
}

/** A "needs attention" tile: tinted when there is something to act on, quiet when there isn't. */
export function AttentionTile({
  icon,
  label,
  value,
  tone,
  href,
}: {
  icon: TileIcon;
  label: string;
  value: number;
  /** How it looks when the count is above zero. "neutral" is a plain count that is neither good nor bad. */
  tone: "danger" | "warn" | "neutral";
  /** Where the count leads. Only used above zero: at zero there is no list to open. */
  href?: string;
}) {
  const on = value > 0;
  const look = !on || tone === "neutral"
    ? { card: "border-gs-gray/10 bg-white", chip: "bg-gs-light text-gs-gray", value: "text-gs-black", note: "text-green-700" }
    : tone === "danger"
      ? { card: "border-gs-red/20 bg-gradient-to-br from-gs-red/10 to-white to-70%", chip: "bg-gs-red text-white", value: "text-gs-red", note: "text-gs-red" }
      : { card: "border-amber-300/60 bg-gradient-to-br from-amber-100 to-white to-70%", chip: "bg-amber-500 text-white", value: "text-amber-700", note: "text-amber-700" };
  const body = (
    <>
      <div className="flex items-center justify-between">
        <span aria-hidden className={`flex h-9 w-9 items-center justify-center rounded-xl ${look.chip}`}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]">
            {TILE_ICONS[icon]}
          </svg>
        </span>
        {on && href && <span aria-hidden className="text-gs-gray transition-transform group-hover:translate-x-0.5">→</span>}
      </div>
      <p className={`mt-4 font-heading text-3xl font-bold tracking-tight ${look.value}`}>{value}</p>
      <p className="mt-0.5 text-[13px] font-medium">{label}</p>
      {tone !== "neutral" && (
        <p className={`mt-1 text-xs font-medium ${look.note}`}>{!on ? "All clear" : tone === "danger" ? "Needs action" : "Keep an eye on it"}</p>
      )}
    </>
  );
  const cls = `group block h-full rounded-2xl border p-4 shadow-sm ${look.card}`;
  return on && href ? (
    <Link href={href} className={`${cls} transition duration-200 hover:-translate-y-0.5 hover:shadow-md`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function Chip({ tone, children }: { tone: "danger" | "warn" | "ok" | "neutral"; children: React.ReactNode }) {
  const color = {
    danger: "bg-gs-red/10 text-gs-red",
    warn: "bg-amber-100 text-amber-700",
    ok: "bg-green-100 text-green-700",
    neutral: "bg-gs-light text-gs-black/70",
  }[tone];
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${color}`}>{children}</span>;
}

/** Tasks as rows: who has it, what it is, and on the right why it is listed (`badge`) with its due date. */
export function TaskList({ tasks, badge }: { tasks: DashTask[]; badge: (t: DashTask) => React.ReactNode }) {
  return (
    <ul className="divide-y divide-gs-gray/10">
      {tasks.map((t) => (
        <li key={t.id} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-gs-light/50">
          <Avatar name={t.assigneeName} />
          <div className="min-w-0 flex-1">
            <Link href={`/projects/${t.projectId}/tasks/${t.id}`} title={t.name} className="block truncate text-sm font-medium hover:underline">
              {t.name}
            </Link>
            <p className="truncate text-xs text-gs-gray" title={`${t.projectName} · ${t.clientName}`}>
              {t.assigneeName ?? <span className="font-medium text-gs-red">Not assigned</span>}
              {` · ${t.projectName} · ${t.clientName}`}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {badge(t)}
            <span className="text-xs text-gs-gray">{`Due ${t.dueDate}`}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export const lateBadge = (t: DashTask) =>
  t.daysLate !== null && t.daysLate > 0 ? <Chip tone="danger">{`${t.daysLate} ${t.daysLate === 1 ? "day" : "days"} late`}</Chip> : null;

/** 1 = amber (normal), 2+ = red (flagged), per PRD 8.8. */
export const revisionBadge = (t: DashTask) => (
  <Chip tone={t.revisionCount >= 2 ? "danger" : "warn"}>{`${t.revisionCount} ${t.revisionCount === 1 ? "revision" : "revisions"}`}</Chip>
);

/** People's open tasks as bars against the busiest person. Anyone with nothing open is named in one line. */
export function WorkloadBars({
  people,
  emptyText,
}: {
  /** `href` opens the person's open tasks. */
  people: { id: string; name: string; open: number; note: React.ReactNode; idleNote?: string; href?: string }[];
  emptyText: string;
}) {
  if (people.length === 0) return <EmptyState text={emptyText} />;
  const busy = people.filter((p) => p.open > 0);
  const free = people.filter((p) => p.open === 0);
  const max = Math.max(1, ...busy.map((p) => p.open));
  return (
    <div className="px-5 py-4">
      {busy.length > 0 && (
        <ul className="flex flex-col gap-4">
          {busy.map((p) => {
            const row = (
              <>
                <Avatar name={p.name} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="truncate text-sm font-medium">{p.name}</span>
                    <span className="shrink-0 text-xs text-gs-gray">{p.note}</span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <span aria-hidden className="h-2 rounded-full bg-sky-500" style={{ width: `calc((100% - 4rem) * ${p.open / max})` }} />
                    <span className="whitespace-nowrap text-xs font-semibold">{`${p.open} open`}</span>
                  </div>
                </div>
              </>
            );
            return (
              <li key={p.id}>
                {p.href ? (
                  <Link href={p.href} className="-mx-2 -my-1.5 flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-gs-light">
                    {row}
                  </Link>
                ) : (
                  <div className="flex items-center gap-3">{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {free.length > 0 && (
        <p className={`text-sm text-gs-gray ${busy.length > 0 ? "mt-4" : ""}`}>
          <span className="font-medium text-gs-black/80">{"Nothing open: "}</span>
          {free.map((p) => (p.idleNote ? `${p.name} (${p.idleNote})` : p.name)).join(", ")}
        </p>
      )}
    </div>
  );
}

/** The checks that found nothing, in one line, instead of an empty card each. */
export function AllClearStrip({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <ul aria-label="All clear" className="mt-6 flex flex-wrap gap-x-6 gap-y-2 rounded-2xl border border-gs-gray/10 bg-white px-5 py-4 text-sm text-gs-gray shadow-sm">
      {items.map((text) => (
        <li key={text} className="inline-flex items-center gap-2">
          <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-green-600">
            {TILE_ICONS.check}
          </svg>
          {text}
        </li>
      ))}
    </ul>
  );
}
