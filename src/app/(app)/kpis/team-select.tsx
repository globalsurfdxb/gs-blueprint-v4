"use client";

import { useRouter } from "next/navigation";
import { Select } from "@/components/select";

/** Narrows the people to one team. Each option opens its own address, so the choice survives a refresh. */
export function TeamSelect({ options, value }: { options: { id: string; name: string; href: string }[]; value: string }) {
  const router = useRouter();
  return (
    <Select
      aria-label="Team"
      value={value}
      onChange={(e) => {
        const next = options.find((o) => o.id === e.target.value);
        if (next) router.push(next.href, { scroll: false });
      }}
      className="w-44 rounded-lg border border-gs-gray/20 bg-white px-3 py-1.5 text-sm"
    >
      {options.map((o) => (
        <option key={o.id} value={o.id}>{o.name}</option>
      ))}
    </Select>
  );
}
