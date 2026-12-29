import Link from "next/link";
import { LegendItem, Ring } from "@/components/dashboard-panels";
import { EmptyState } from "@/components/dashboard-ui";
import { SEGMENTS } from "@/components/sprint-progress";
import type { TeamProgressData, TeamProgressRow } from "@/lib/team-progress";

/** The Search status that lists the same tasks as each segment. */
const STATUS_OF = { completed: "COMPLETED", review: "REVIEW", inProgress: "WORKING", notStarted: "TODO" } as const;

/** One team: a ring split by status around the share done, and the counts behind it. Every part opens its tasks in Search. */
function TeamCard({ team, from, to }: { team: TeamProgressRow; from: string; to: string }) {
  const due = `/search?team=${team.id}&level=main&dueFrom=${from}&dueTo=${to}`;
  const hrefOf = (key: keyof typeof STATUS_OF) => `${due}&status=${STATUS_OF[key]}`;
  return (
    <li className="flex flex-col rounded-2xl border border-gs-gray/15 p-4">
      <div className="flex items-center gap-4">
        <Ring size={84} parts={SEGMENTS.map((s) => ({ key: s.key, value: team[s.key], color: s.ring, label: s.label, href: hrefOf(s.key) }))}>
          {team.percent === null ? (
            <span className="font-heading text-lg font-bold tracking-tight text-gs-gray">—</span>
          ) : (
            <Link href={due} tabIndex={-1} aria-hidden className="pointer-events-auto outline-none font-heading text-lg font-bold tracking-tight hover:text-gs-red">
              {`${team.percent}%`}
            </Link>
          )}
        </Ring>
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold" title={team.name}>{team.name}</h3>
          <p className="mt-0.5 text-sm text-gs-gray">
            {team.percent === null ? (
              "None due this month"
            ) : (
              <Link href={due} aria-label={`${team.completed} of ${team.total} done: ${team.name}`} className="underline-offset-2 hover:text-gs-black hover:underline">
                {`${team.completed} of ${team.total} done`}
              </Link>
            )}
          </p>
          {team.overdue > 0 && (
            <Link
              href={`/reports/overdue?team=${team.id}`}
              title="All late tasks, including earlier months"
              aria-label={`${team.overdue} overdue: ${team.name}`}
              className="mt-2 inline-flex items-center gap-1 rounded-full bg-gs-red/10 px-2.5 py-1 text-xs font-semibold text-gs-red transition-colors hover:bg-gs-red hover:text-white"
            >
              {`${team.overdue} overdue`}
              <span aria-hidden>→</span>
            </Link>
          )}
        </div>
      </div>
      {team.percent !== null && (
        <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-gs-gray/10 pt-3 text-xs text-gs-gray">
          {SEGMENTS.filter((s) => team[s.key] > 0).map((s) => (
            <LegendItem key={s.key} dot={s.dot} value={team[s.key]} label={s.label} href={hrefOf(s.key)} />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * Team Progress (Super Admin and Manager dashboard): a card per team with work due this month or anything overdue, and
 * one quiet line naming the teams with neither. Null = not shown.
 */
export function TeamProgressSection({ data }: { data: TeamProgressData | null }) {
  if (!data) return null;
  const isQuiet = (t: TeamProgressRow) => t.total === 0 && t.overdue === 0;
  const busy = data.teams.filter((t) => !isQuiet(t));
  const quiet = data.teams.filter(isQuiet);
  const done = data.teams.reduce((n, t) => n + t.completed, 0);
  const total = data.teams.reduce((n, t) => n + t.total, 0);

  return (
    <section id="team-progress" className="mt-8 scroll-mt-24 rounded-2xl border border-gs-gray/10 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-heading text-base font-semibold tracking-tight">Team Progress</h2>
        <p className="text-sm text-gs-gray">
          {total > 0 ? `${data.monthLabel}: ${done} of ${total} tasks done` : data.monthLabel}
        </p>
      </div>

      {data.teams.length === 0 && <EmptyState text="No teams set up yet." />}
      {busy.length > 0 && (
        <ul className="mt-4 grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr))]">
          {busy.map((t) => (
            <TeamCard key={t.id} team={t} from={data.from} to={data.to} />
          ))}
        </ul>
      )}
      {quiet.length > 0 && (
        <p className="mt-4 text-sm text-gs-gray">
          <span className="font-medium text-gs-black/80">{"Nothing due this month: "}</span>
          {quiet.map((t) => t.name).join(", ")}
        </p>
      )}
    </section>
  );
}
