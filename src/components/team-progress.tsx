import Link from "next/link";
import { EmptyState } from "@/components/dashboard-ui";
import { SEGMENTS } from "@/components/sprint-progress";
import type { TeamProgressData, TeamProgressRow } from "@/lib/team-progress";

/** One team: completion as the headline number, a bar split by status, and the counts behind it. */
function TeamCard({ team }: { team: TeamProgressRow }) {
  return (
    <li className="flex flex-col rounded-xl border border-gs-gray/15 p-4">
      <div className="flex min-h-6 items-start justify-between gap-3">
        <h3 className="text-sm font-semibold leading-6">{team.name}</h3>
        {team.overdue > 0 && (
          <Link
            href={`/reports/overdue?team=${team.id}`}
            title="All late tasks, including earlier months"
            aria-label={`${team.overdue} overdue: ${team.name}`}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gs-red/10 px-2.5 py-1 text-xs font-semibold tabular-nums text-gs-red transition-colors hover:bg-gs-red hover:text-white"
          >
            {`${team.overdue} overdue`}
            <span aria-hidden>→</span>
          </Link>
        )}
      </div>

      {team.percent === null ? (
        <p className="mt-3 text-sm text-gs-gray">No tasks due this month</p>
      ) : (
        <>
          <p className="mt-3 flex items-baseline gap-2">
            <span className="font-heading text-3xl font-bold tracking-tight">{`${team.percent}%`}</span>
            <span className="text-sm text-gs-gray">{`${team.completed} of ${team.total} done`}</span>
          </p>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={team.percent}
            aria-label={`${team.name} progress`}
            className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-full"
          >
            {SEGMENTS.filter((s) => team[s.key] > 0).map((s) => (
              <span
                key={s.key}
                title={`${s.label}: ${team[s.key]} of ${team.total}`}
                className={`h-full min-w-1 ${s.bar}`}
                style={{ flexGrow: team[s.key], flexBasis: 0 }}
              />
            ))}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gs-gray">
            {SEGMENTS.filter((s) => team[s.key] > 0).map((s) => (
              <li key={s.key} className="inline-flex items-center gap-1.5">
                <span aria-hidden className={`h-2 w-2 rounded-full ${s.dot}`} />
                <span className="font-semibold tabular-nums text-gs-black">{team[s.key]}</span>
                {s.label}
              </li>
            ))}
          </ul>
        </>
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
        <ul className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {busy.map((t) => (
            <TeamCard key={t.id} team={t} />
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
