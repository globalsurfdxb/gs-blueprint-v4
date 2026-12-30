import Link from "next/link";
import type { KpiPeriod, KpiPeriodType } from "@/lib/kpi/periods";
import { periodLabel } from "@/lib/kpi/present";

function Segments({ label, options }: { label: string; options: { name: string; href: string; active: boolean }[] }) {
  return (
    <nav aria-label={label} className="inline-flex gap-0.5 rounded-[0.625rem] bg-gs-gray/10 p-0.5">
      {options.map((o) => (
        <Link
          key={o.name}
          href={o.href}
          aria-current={o.active ? "true" : undefined}
          className={`flex h-8 items-center whitespace-nowrap rounded-lg px-4 text-[0.8125rem] font-medium transition-colors ${
            o.active ? "bg-white text-gs-black shadow-sm" : "text-gs-gray hover:text-gs-black"
          }`}
        >
          {o.name}
        </Link>
      ))}
    </nav>
  );
}

/** Switches between the two KPI pages, for those who have both. */
export function KpiTabs({ active }: { active: "people" | "projects" }) {
  return (
    <div className="mt-5">
      <Segments
        label="KPI pages"
        options={[
          { name: "People and teams", href: "/kpis", active: active === "people" },
          { name: "Projects and clients", href: "/kpis/projects", active: active === "projects" },
        ]}
      />
    </div>
  );
}

/** Weekly or monthly, and the arrows to the period before and after. */
export function PeriodNav({
  period,
  older,
  newer,
  inProgress,
  href,
}: {
  period: KpiPeriod;
  older: string | null;
  newer: string | null;
  inProgress: boolean;
  /** Switching between weeks and months starts at the latest one. */
  href: (next: { type?: KpiPeriodType; start?: string }) => string;
}) {
  const unit = period.type === "WEEK" ? "week" : "month";
  const arrow = "flex h-8 w-8 items-center justify-center rounded-lg text-gs-gray";
  const step = (start: string | null, label: string, sign: string) =>
    start ? (
      <Link href={href({ start })} aria-label={`${label} ${unit}`} className={`${arrow} hover:bg-white hover:text-gs-black`}>{sign}</Link>
    ) : (
      <span aria-hidden className={`${arrow} opacity-30`}>{sign}</span>
    );
  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
      <Segments
        label="Period length"
        options={(["WEEK", "MONTH"] as const).map((t) => ({ name: t === "WEEK" ? "Weekly" : "Monthly", href: href({ type: t }), active: t === period.type }))}
      />
      <div className="flex items-center gap-1">
        {step(older, "Previous", "←")}
        <span className="min-w-48 text-center text-sm font-medium tabular-nums">
          {periodLabel(period)}
          {inProgress && <span className="block text-xs font-normal text-gs-gray">{`This ${unit}, so far`}</span>}
        </span>
        {step(newer, "Next", "→")}
      </div>
    </div>
  );
}
