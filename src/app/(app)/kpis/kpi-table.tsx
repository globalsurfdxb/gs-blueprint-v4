import type { KpiDef } from "@/lib/kpi/catalog";
import { present } from "@/lib/kpi/present";
import type { KpiRow } from "@/lib/kpi/view";

export function KpiTable({ rows, nameLabel, kpis }: { rows: KpiRow[]; nameLabel: string; kpis: KpiDef[] }) {
  return (
    <div className="mt-2 overflow-x-auto rounded-xl border border-gs-gray/10">
      <table className="w-full min-w-[820px] text-sm">
        <thead className="border-b border-gs-gray/10 bg-gs-light/60 text-left text-[11px] font-semibold uppercase tracking-wider text-gs-gray">
          <tr>
            <th className="whitespace-nowrap px-4 py-2">{nameLabel}</th>
            {kpis.map((k) => (
              <th key={k.key} className="whitespace-nowrap px-4 py-2" title={k.description}>{k.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-gs-gray/10 align-top">
              <td className="whitespace-nowrap px-4 py-2.5">
                <span className="block font-medium">{r.name}</span>
                {r.detail && <span className="block text-xs text-gs-gray">{r.detail}</span>}
              </td>
              {kpis.map((k) => {
                const p = present(k, r.figures[k.key]);
                return (
                  <td key={k.key} className="whitespace-nowrap px-4 py-2.5 tabular-nums">
                    <span className={`block ${p.alert ? "font-semibold text-gs-red" : p.muted ? "text-gs-gray" : "font-semibold"}`}>
                      {p.value}
                    </span>
                    <span className="block text-xs text-gs-gray">{p.basis}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
