/**
 * Fuzzy title matching for the ⌘K palette. Deliberately small: a whole-title
 * match beats a prefix, a prefix beats a word start, a word start beats a
 * substring, and a substring beats letters in order with gaps. Recently opened
 * items win ties.
 */

/** Lowercased, accents stripped, runs of whitespace collapsed. */
export function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const WORD_BREAK = /[\s\-_/.,:;()[\]'"]/;

/** True when `i` starts a word in `text` (after a space, dash, slash…). */
function startsWord(text: string, i: number): boolean {
  return i === 0 || WORD_BREAK.test(text[i - 1]!);
}

/**
 * How well `query` matches `text`: higher is better, null when it doesn't.
 * Both are normalized here, so callers pass raw strings.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = normalize(query);
  if (!q) return 0;
  const t = normalize(text);
  if (!t) return null;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 900 - Math.min(t.length - q.length, 100);

  // A substring: best when it starts a word, earlier is better.
  let at = t.indexOf(q);
  let bestSub: number | null = null;
  while (at !== -1) {
    const score = (startsWord(t, at) ? 700 : 500) - Math.min(at, 100);
    if (bestSub === null || score > bestSub) bestSub = score;
    at = t.indexOf(q, at + 1);
  }
  if (bestSub !== null) return bestSub;

  // Every word of the query found (in any order): "plan ide" finds "IDE plan".
  const words = q.split(" ");
  if (words.length > 1 && words.every((w) => t.includes(w))) {
    return 400 - words.reduce((sum, w) => sum + Math.min(t.indexOf(w), 50), 0);
  }

  // Letters in order, each as early as possible; word starts earn a bonus, gaps cost.
  const letters = q.replace(/ /g, "");
  let score = 300;
  let pos = 0;
  let prev = -1;
  for (const ch of letters) {
    const found = t.indexOf(ch, pos);
    if (found === -1) return null;
    const wordStart = startsWord(t, found);
    // A letter far from the last one is a coincidence, unless it starts a word (initials).
    if (prev !== -1 && found - prev > 24 && !wordStart) return null;
    if (wordStart) score += 8;
    if (prev !== -1) score -= Math.min(found - prev - 1, 20);
    else score -= Math.min(found, 20);
    prev = found;
    pos = found + 1;
  }
  // A scattered match that cost more than it earned is noise.
  return score > 100 ? score : null;
}

export interface Rankable {
  /** What's matched against. */
  title: string;
  /** Matched too, worth less: the project/folder path. */
  path?: string;
}

/**
 * The items matching `query`, best first. `recentRank` gives an item's place
 * in the recent list (0 = most recent) or -1; with an empty query only recent
 * items come back, most recent first.
 */
export function rankItems<T extends Rankable>(
  items: readonly T[],
  query: string,
  recentRank: (item: T) => number,
  limit = 50,
): T[] {
  const q = normalize(query);
  if (!q) {
    return items
      .map((item) => ({ item, r: recentRank(item) }))
      .filter((x) => x.r >= 0)
      .sort((a, b) => a.r - b.r)
      .slice(0, limit)
      .map((x) => x.item);
  }
  const scored: { item: T; score: number; title: string }[] = [];
  for (const item of items) {
    const onTitle = fuzzyScore(q, item.title || "Untitled");
    const onPath = item.path ? fuzzyScore(q, item.path) : null;
    // A path match counts for much less than a title match.
    const base = Math.max(onTitle ?? -Infinity, onPath === null ? -Infinity : onPath - 400);
    if (base === -Infinity) continue;
    const r = recentRank(item);
    // Recent items get a small lift (most recent most), enough to break near-ties only.
    const boost = r >= 0 ? 30 - r * 2 : 0;
    scored.push({ item, score: base + boost, title: normalize(item.title || "Untitled") });
  }
  scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return scored.slice(0, limit).map((x) => x.item);
}
