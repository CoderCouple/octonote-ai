/**
 * What an agent changed in one item, counted the way people read it: blocks
 * (a note) or items (a canvas) added, removed and edited. Compared by id;
 * entries without one (older stored notes) are compared by content.
 */

export interface ChangeCounts {
  added: number;
  removed: number;
  changed: number;
}

export const NO_CHANGES: ChangeCounts = { added: 0, removed: 0, changed: 0 };

/** Top-level blocks of a note document (`{ blocks }`) or a bare block list. */
export function noteBlocks(doc: unknown): unknown[] {
  if (Array.isArray(doc)) return doc;
  if (doc && typeof doc === "object" && Array.isArray((doc as { blocks?: unknown }).blocks))
    return (doc as { blocks: unknown[] }).blocks;
  return [];
}

/** Items of an octodraw document (`{ version, items }`). */
export function canvasItems(doc: unknown): unknown[] {
  if (doc && typeof doc === "object" && Array.isArray((doc as { items?: unknown }).items))
    return (doc as { items: unknown[] }).items;
  return [];
}

/** BlockNote's empty trailing paragraph isn't something anyone added. */
function isEmptyParagraph(block: unknown): boolean {
  if (!block || typeof block !== "object") return false;
  const b = block as { type?: unknown; content?: unknown; children?: unknown };
  return (
    b.type === "paragraph" &&
    (!Array.isArray(b.content) || b.content.length === 0) &&
    (!Array.isArray(b.children) || b.children.length === 0)
  );
}

function idOf(entry: unknown): string | null {
  if (!entry || typeof entry !== "object") return null;
  const id = (entry as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

/** JSON with sorted keys, so key order never counts as an edit. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

/** Counts added / removed / edited entries between two lists. */
export function countChanges(before: unknown[], after: unknown[]): ChangeCounts {
  const counts = { added: 0, removed: 0, changed: 0 };
  const beforeById = new Map<string, string>();
  // Entries without ids: a multiset of their content.
  const beforeLoose = new Map<string, number>();
  for (const entry of before) {
    const id = idOf(entry);
    if (id) beforeById.set(id, stable(entry));
    else beforeLoose.set(stable(entry), (beforeLoose.get(stable(entry)) ?? 0) + 1);
  }
  const seen = new Set<string>();
  for (const entry of after) {
    const id = idOf(entry);
    if (id && beforeById.has(id)) {
      seen.add(id);
      if (beforeById.get(id) !== stable(entry)) counts.changed += 1;
      continue;
    }
    const key = stable(entry);
    const left = beforeLoose.get(key) ?? 0;
    if (!id && left > 0) beforeLoose.set(key, left - 1);
    else counts.added += 1;
  }
  for (const id of beforeById.keys()) if (!seen.has(id)) counts.removed += 1;
  for (const left of beforeLoose.values()) counts.removed += left;
  return counts;
}

export function countNoteChanges(before: unknown, after: unknown): ChangeCounts {
  const strip = (blocks: unknown[]) => blocks.filter((b) => !isEmptyParagraph(b));
  return countChanges(strip(noteBlocks(before)), strip(noteBlocks(after)));
}

export function countCanvasChanges(before: unknown, after: unknown): ChangeCounts {
  return countChanges(canvasItems(before), canvasItems(after));
}

/** "2 blocks added · 1 removed", "3 items edited", "No visible changes". */
export function describeCounts(counts: ChangeCounts, noun: "block" | "item"): string {
  const parts: string[] = [];
  const plural = (n: number) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  if (counts.added) parts.push(`${plural(counts.added)} added`);
  if (counts.removed) parts.push(parts.length ? `${counts.removed} removed` : `${plural(counts.removed)} removed`);
  if (counts.changed) parts.push(parts.length ? `${counts.changed} edited` : `${plural(counts.changed)} edited`);
  return parts.length ? parts.join(" · ") : "No visible changes";
}
