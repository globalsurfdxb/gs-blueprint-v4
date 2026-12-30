import type { KpiDef } from "@/lib/kpi/catalog";

export function KpiGlossary({ kpis, note }: { kpis: KpiDef[]; note: string }) {
  return (
    <section className="mt-6 rounded-2xl border border-gs-gray/10 bg-white p-5 shadow-sm">
      <h2 className="font-heading text-base font-semibold tracking-tight">What each KPI means</h2>
      <dl className="mt-3 grid gap-x-8 gap-y-3 text-sm md:grid-cols-2">
        {kpis.map((k) => (
          <div key={k.key}>
            <dt className="font-medium">{k.name}</dt>
            <dd className="text-gs-gray">{k.description}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-sm text-gs-gray">{note}</p>
    </section>
  );
}
