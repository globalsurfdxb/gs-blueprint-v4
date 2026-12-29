import Link from "next/link";
import { KpiTile } from "@/app/(app)/kpis/kpi-tile";
import { KPI_CATALOG } from "@/lib/kpi/catalog";
import { periodLabel } from "@/lib/kpi/present";
import type { AgencyKpis } from "@/lib/kpi/view";

/** The agency's KPIs for the month, on the Manager dashboard. Null = not shown. */
export function KpiSummarySection({ data, today }: { data: AgencyKpis | null; today: string }) {
  if (!data) return null;
  const now = data[data.length - 1]?.period;
  return (
    <section id="kpis" className="mt-8 scroll-mt-24 rounded-2xl border border-gs-gray/10 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-heading text-base font-semibold tracking-tight">
          <Link href="/kpis?view=month" className="inline-flex items-center gap-1.5 transition-colors hover:text-gs-red">
            KPIs
            <span aria-hidden className="text-sm font-normal text-gs-gray/60">→</span>
          </Link>
        </h2>
        {now && <p className="text-sm text-gs-gray">{`Whole agency, ${periodLabel(now)}${now.end >= today ? " so far" : ""}`}</p>}
      </div>
      {now ? (
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {KPI_CATALOG.map((k) => (
            <Link key={k.key} href="/kpis?view=month" className="grid rounded-2xl transition duration-200 hover:-translate-y-0.5 hover:shadow-md">
              <KpiTile kpi={k} unit="month" history={data.map((p) => p.figures[k.key])} />
            </Link>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-sm text-gs-gray">No KPI figures yet. The first ones appear after tonight&apos;s update.</p>
      )}
    </section>
  );
}
