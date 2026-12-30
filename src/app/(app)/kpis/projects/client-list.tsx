"use client";

import { useState } from "react";
import Link from "next/link";
import type { ProjectTone } from "@/lib/kpi/project-summary";
import { TONES } from "../person-avatar";

export type ClientCard = {
  id: string;
  name: string;
  /** Shows only this client, or everyone again when it is the one shown. */
  href: string;
  projects: { id: string; name: string; tone: ProjectTone }[];
  note: string;
};

const SHOWN = 12;

/** One line of equal blocks, 14 to 64px wide. Past what fits, they wrap at the same size (the 0.1px keeps rounding from wrapping early). */
const blockWidth = (count: number) => `clamp(14px, calc((100% - ${(count - 1) * 4}px) / ${count} - 0.1px), 64px)`;

/** Every client with a square per project, coloured by how it stands. Choosing one narrows the page to it. */
export function ClientList({ clients, selected }: { clients: ClientCard[]; selected: string | null }) {
  const [all, setAll] = useState(false);
  // The chosen client stays in sight even when it is further down.
  const shown = all ? clients : clients.filter((c, i) => i < SHOWN || c.id === selected);
  return (
    <div>
      <ul className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {shown.map((c) => {
          const active = c.id === selected;
          return (
            <li key={c.id}>
              <Link
                href={c.href}
                scroll={false}
                aria-current={active ? "true" : undefined}
                className={`flex h-full flex-col rounded-xl border bg-white p-3.5 transition duration-200 hover:-translate-y-0.5 hover:shadow-md ${
                  active ? "border-gs-black ring-1 ring-gs-black" : "border-gs-gray/15"
                } ${selected && !active ? "opacity-60 hover:opacity-100" : ""}`}
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-sm font-semibold" title={c.name}>{c.name}</span>
                  <span className="shrink-0 text-xs text-gs-gray">{`${c.projects.length} project${c.projects.length === 1 ? "" : "s"}`}</span>
                </span>
                <span aria-hidden className="mt-2.5 flex flex-wrap gap-1">
                  {c.projects.map((p) => (
                    <span key={p.id} title={p.name} className={`h-3.5 flex-none rounded ${TONES[p.tone]}`} style={{ width: blockWidth(c.projects.length) }} />
                  ))}
                </span>
                <span className="mt-2 text-xs text-gs-gray">{c.note}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      {clients.length > SHOWN && (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="mt-3 text-sm font-medium underline-offset-2 hover:underline">
          {all ? "Show fewer" : `Show all ${clients.length} clients`}
        </button>
      )}
    </div>
  );
}
