/**
 * A simple line diff for the History preview: an item's content at a revision
 * is flattened to readable lines (markdown for notes, one line per canvas
 * item, slide text for decks), and two such lists are compared with an LCS.
 * It is for showing what changed, not for merging, so it stays small.
 */
import type { RevisedKind, RevisionContent } from "../types";

export type DiffOp = { type: "same" | "added" | "removed"; text: string };

/** Past this many cells (rows × cols) the LCS table is skipped for a plain "all replaced". */
const MAX_CELLS = 4_000_000;

/**
 * Lines of `before` and `after` in order, each marked same / added / removed.
 * Common start and end are matched first, so a small edit in a long note
 * stays cheap.
 */
export function diffLines(before: string[], after: string[]): DiffOp[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endB = before.length;
  let endA = after.length;
  while (endB > start && endA > start && before[endB - 1] === after[endA - 1]) {
    endB--;
    endA--;
  }

  const head: DiffOp[] = before.slice(0, start).map((text) => ({ type: "same", text }));
  const tail: DiffOp[] = before.slice(endB).map((text) => ({ type: "same", text }));
  const b = before.slice(start, endB);
  const a = after.slice(start, endA);

  let middle: DiffOp[];
  if (b.length === 0) middle = a.map((text) => ({ type: "added", text }));
  else if (a.length === 0) middle = b.map((text) => ({ type: "removed", text }));
  else if (b.length * a.length > MAX_CELLS)
    middle = [...b.map((text) => ({ type: "removed" as const, text })), ...a.map((text) => ({ type: "added" as const, text }))];
  else middle = lcsDiff(b, a);

  return [...head, ...middle, ...tail];
}

function lcsDiff(b: string[], a: string[]): DiffOp[] {
  const n = b.length;
  const m = a.length;
  // lcs[i][j] = length of the LCS of b[i..] and a[j..], flattened.
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] = b[i] === a[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  const out: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (b[i] === a[j]) {
      out.push({ type: "same", text: b[i] });
      i++;
      j++;
    } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) {
      // Removals before additions, so a changed line reads old → new.
      out.push({ type: "removed", text: b[i++] });
    } else {
      out.push({ type: "added", text: a[j++] });
    }
  }
  while (i < n) out.push({ type: "removed", text: b[i++] });
  while (j < m) out.push({ type: "added", text: a[j++] });
  return out;
}

/** How many lines were added and removed. */
export function diffStats(ops: DiffOp[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const op of ops) {
    if (op.type === "added") added++;
    else if (op.type === "removed") removed++;
  }
  return { added, removed };
}

// --- Content → lines ---------------------------------------------------------

/** An item's content at a revision as readable lines (blank lines dropped). */
export function contentLines(kind: RevisedKind, content: Pick<RevisionContent, "document" | "contentMd">): string[] {
  if (kind === "page") {
    if (typeof content.contentMd === "string" && content.contentMd.trim()) return markdownLines(content.contentMd);
    if (Array.isArray(content.document)) return noteBlockLines(content.document, 0);
  }
  if (kind === "canvas") {
    const items = isRecord(content.document) ? content.document.items : undefined;
    if (Array.isArray(items)) return items.map(canvasItemLine).filter((l): l is string => l !== null);
  }
  if (typeof content.contentMd === "string" && content.contentMd.trim()) return markdownLines(content.contentMd);
  return textLines(content.document);
}

function markdownLines(md: string): string[] {
  return md
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== "");
}

/** BlockNote blocks: one line per block (code keeps its own lines), children indented. */
function noteBlockLines(blocks: unknown[], depth: number): string[] {
  const out: string[] = [];
  const indent = "  ".repeat(depth);
  for (const block of blocks) {
    if (!isRecord(block)) continue;
    const type = typeof block.type === "string" ? block.type : "paragraph";
    const props = isRecord(block.props) ? block.props : {};
    const text = inlineText(block.content);
    if (type === "codeBlock") {
      for (const line of text.split("\n")) if (line.trim()) out.push(`${indent}${line}`);
    } else if (text.trim()) {
      out.push(`${indent}${blockPrefix(type, props)}${text}`);
    } else if (!["paragraph", "heading", "bulletListItem", "numberedListItem", "checkListItem", "quote"].includes(type)) {
      // A block without text (image, canvas reference, interactive…) still counts as a line.
      const label = typeof props.kind === "string" ? props.kind : typeof props.name === "string" ? props.name : type;
      out.push(`${indent}[${label}]`);
    }
    if (Array.isArray(block.children)) out.push(...noteBlockLines(block.children, depth + 1));
  }
  return out;
}

function blockPrefix(type: string, props: Record<string, unknown>): string {
  switch (type) {
    case "heading":
      return `${"#".repeat(typeof props.level === "number" ? Math.min(Math.max(props.level, 1), 6) : 1)} `;
    case "bulletListItem":
      return "- ";
    case "numberedListItem":
      return "1. ";
    case "checkListItem":
      return props.checked ? "[x] " : "[ ] ";
    case "quote":
      return "> ";
    default:
      return "";
  }
}

/** Plain text of BlockNote inline content (text, links, inline math). */
function inlineText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((node) => {
      if (!isRecord(node)) return "";
      if (typeof node.text === "string") return node.text;
      if (Array.isArray(node.content)) return inlineText(node.content);
      if (isRecord(node.props) && typeof node.props.expression === "string") return `$${node.props.expression}$`;
      return "";
    })
    .join("");
}

const CANVAS_LABEL: Record<string, string> = {
  shape: "Shape",
  text: "Text",
  sticky: "Sticky",
  image: "Image",
  frame: "Frame",
  code: "Code",
  pen: "Drawing",
  line: "Arrow",
  icon: "Icon",
  figure: "Figure",
  neural: "Neural",
};

/** "Shape: Login", "Arrow: calls", "Figure: flowchart TD". Position and style are left out. */
function canvasItemLine(item: unknown): string | null {
  if (!isRecord(item)) return null;
  const type = typeof item.type === "string" ? item.type : "item";
  const label = CANVAS_LABEL[type] ?? type[0]!.toUpperCase() + type.slice(1);
  const words = [item.text, item.title, item.name, item.alt, item.piece, typeof item.source === "string" ? item.source.split("\n")[0] : undefined]
    .filter((v): v is string => typeof v === "string" && v.trim() !== "")
    .map((v) => v.replace(/\s+/g, " ").trim());
  return words.length ? `${label}: ${words[0]}` : label;
}

/** Fallback for any other document (decks): every text-like string in reading order. */
function textLines(doc: unknown): string[] {
  const out: string[] = [];
  const visit = (v: unknown, key: string | null) => {
    if (typeof v === "string") {
      if (key !== null && TEXT_KEYS.has(key)) for (const line of markdownLines(v)) out.push(line);
    } else if (Array.isArray(v)) {
      for (const x of v) visit(x, key);
    } else if (isRecord(v)) {
      for (const [k, x] of Object.entries(v)) visit(x, k);
    }
  };
  visit(doc, null);
  return out;
}

const TEXT_KEYS = new Set(["title", "subtitle", "text", "body", "markdown", "content", "notes", "caption", "label", "heading"]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
