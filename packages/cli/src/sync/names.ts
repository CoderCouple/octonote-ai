/**
 * File names for `octonote sync`: titles become safe, unique names on every
 * OS (macOS and Windows are case-insensitive, Windows refuses some names and
 * characters), and paths go back to their kind by their ending.
 */

export type FileKind = "note" | "canvas" | "deck";

export const EXT: Record<FileKind, string> = {
  note: ".md",
  canvas: ".canvas.json",
  deck: ".deck.json",
};

/** Inside a stack's folder: its note, its canvas and the marker that makes the folder a stack. */
export const STACK_NOTE = "note.md";
export const STACK_CANVAS = "canvas.canvas.json";
export const STACK_MARKER = ".stack";

/** The sync folder's own files (never items). */
export const STATE_DIR = ".octonote";
export const README = "README.md";

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const MAX = 100;

/** A title as a file or folder name: no path or forbidden characters, no leading dot, not empty. */
export function sanitizeName(title: string): string {
  let name = title
    .normalize("NFC")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[/\\:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    // No hidden files, and Windows drops trailing dots and spaces.
    .replace(/^[.\s]+/, "")
    .replace(/[.\s]+$/, "");
  if (name.length > MAX) name = name.slice(0, MAX).trim();
  if (!name) name = "Untitled";
  if (RESERVED.test(name)) name = `${name}_`;
  return name;
}

/** The kind of a file by its ending, and its title part; null for anything else. */
export function classify(fileName: string): { kind: FileKind; base: string } | null {
  const lower = fileName.toLowerCase();
  for (const kind of ["canvas", "deck", "note"] as const) {
    const ext = EXT[kind];
    if (lower.endsWith(ext) && fileName.length > ext.length)
      return { kind, base: fileName.slice(0, -ext.length) };
  }
  return null;
}

/** The file next to `fileName` that holds the online copy of a conflict: "Plan (online).md". */
export function onlineName(fileName: string): string {
  const c = classify(fileName);
  return c ? `${c.base} (online)${EXT[c.kind]}` : `${fileName} (online)`;
}

/**
 * Names taken in one folder, compared the way case-insensitive file systems
 * do. `claim` returns the name itself when free, else "Name (2)", "Name (3)"…
 */
export class NameSpace {
  private readonly taken = new Set<string>();

  constructor(existing: Iterable<string> = []) {
    for (const n of existing) this.taken.add(key(n));
  }

  has(name: string) {
    return this.taken.has(key(name));
  }

  add(name: string) {
    this.taken.add(key(name));
  }

  /** A free name made from `base` + `ext` (ext "" for folders), now taken. */
  claim(base: string, ext = ""): string {
    let name = `${base}${ext}`;
    for (let n = 2; this.has(name); n++) name = `${base} (${n})${ext}`;
    this.add(name);
    return name;
  }
}

const key = (name: string) => name.normalize("NFC").toLowerCase();

/** "a/b" + "c" → "a/b/c"; paths in the state are always "/"-separated and relative. */
export const joinRel = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

export const dirOf = (rel: string) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");

export const baseOf = (rel: string) => rel.slice(rel.lastIndexOf("/") + 1);
