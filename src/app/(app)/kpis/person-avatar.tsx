/** First letter of the first and last word, so "Sample SEO 1" and "Sample SEO 2" stay apart. */
export function initials(name: string) {
  const words = name.split(/[\s()]+/).filter(Boolean);
  return [words[0], ...(words.length > 1 ? [words[words.length - 1]] : [])].map((w) => w?.[0]?.toUpperCase() ?? "").join("");
}

export type Tone = "ahead" | "behind" | "problem" | "none";

/** Fill and text together, since each fill needs its own readable text colour. */
export const TONES: Record<Tone, string> = {
  ahead: "bg-kpi-ahead text-white",
  behind: "bg-kpi-behind text-gs-black",
  problem: "bg-kpi-problem text-white",
  none: "bg-gs-gray/15 text-gs-black/70",
};

export function PersonAvatar({ name, tone, className = "" }: { name: string; tone: Tone; className?: string }) {
  return (
    <span aria-hidden className={`flex shrink-0 items-center justify-center rounded-full font-semibold transition-colors duration-500 ${TONES[tone]} ${className}`}>
      {initials(name)}
    </span>
  );
}
