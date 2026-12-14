// @mentions inside task comments. Pure and client-safe.
//
// Stored form, inside the comment text: "@[Display Name](userId)". The id keeps a mention pointing at the right
// person even when two people share a name; the name is what's shown. People never see or type this form: the
// comment box shows "@Display Name" and turns it into the stored form on submit (encodeMentions), the server re-checks
// every mention before saving (resolveMentions in comment-mentions.ts), and comment views show a highlighted
// "@Display Name" (CommentText).

export type Mention = { id: string; name: string };

/** One person who can be tagged: the dropdown shows the name, with their role/team as `detail`. */
export type MentionCandidate = Mention & { detail: string };

const TOKEN = /@\[([^\]\n]{1,120})\]\(([A-Za-z0-9_-]{1,64})\)/g;

export type CommentSegment = { type: "text"; text: string } | { type: "mention"; id: string; name: string };

/** Comment text split into plain text and mentions, in order. */
export function parseMentions(text: string): CommentSegment[] {
  const out: CommentSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) out.push({ type: "text", text: text.slice(last, m.index) });
    out.push({ type: "mention", name: m[1], id: m[2] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out;
}

/** Every mention token in the text, rewritten by `fn` (which returns the replacement text). */
export function mapMentionTokens(text: string, fn: (m: Mention) => string): string {
  return text.replace(TOKEN, (_all, name: string, id: string) => fn({ id, name }));
}

/** The ids of the people mentioned in stored text, each once, in order of first mention. */
export function mentionedIds(text: string): string[] {
  return Array.from(new Set(Array.from(text.matchAll(TOKEN), (m) => m[2])));
}

/** A name as it can sit inside a token: no square brackets or line breaks (parentheses are fine). */
export function mentionName(name: string): string {
  return name.replace(/[[\]\r\n]/g, "").trim();
}

export function mentionToken(m: Mention): string {
  return `@[${mentionName(m.name)}](${m.id})`;
}

/** Stored text → what the comment box shows ("@Name"), plus the people mentioned in it. For editing a comment. */
export function toEditable(text: string): { plain: string; mentions: Mention[] } {
  const mentions = new Map<string, Mention>();
  const plain = mapMentionTokens(text, (m) => {
    if (!mentions.has(m.id)) mentions.set(m.id, m);
    return `@${m.name}`;
  });
  return { plain, mentions: Array.from(mentions.values()) };
}

/** Stored text as plain reading text ("@Name"), e.g. for a preview. */
export function mentionsAsPlainText(text: string): string {
  return mapMentionTokens(text, (m) => `@${m.name}`);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * What the comment box shows → stored text: each "@Name" of a person in `mentions` becomes their token. Matching
 * ignores case, tries longer names first (so "@Ann Marie" isn't read as "@Ann"), and only counts a whole name: the @
 * must start a word and the name must end one, so an email address or "@Annabel" doesn't match "Ann".
 */
export function encodeMentions(plain: string, mentions: Mention[]): string {
  // Keyed by the name exactly as the box shows it (that's what was inserted); the token tidies it (mentionToken).
  const byName = new Map<string, Mention>();
  for (const m of mentions) {
    const name = m.name.trim();
    if (name && !byName.has(name.toLowerCase())) byName.set(name.toLowerCase(), { id: m.id, name });
  }
  if (byName.size === 0) return plain;
  const names = Array.from(byName.values(), (m) => m.name).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_])@(${names.map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}_])`, "giu");
  return plain.replace(pattern, (_all, before: string, name: string) => before + mentionToken(byName.get(name.toLowerCase())!));
}
