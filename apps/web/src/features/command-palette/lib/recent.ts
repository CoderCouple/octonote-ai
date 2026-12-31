/**
 * The last 10 items opened, per browser and workspace, so the palette can
 * list them when nothing is typed. Only kind + id are kept; titles come from
 * the live lists, so a rename shows at once and a deleted item drops out.
 */
export type PaletteKind = "page" | "canvas" | "stack" | "deck" | "project";

export interface RecentEntry {
  kind: PaletteKind;
  id: string;
}

export const RECENT_LIMIT = 10;
const KEY_PREFIX = "octonote:palette-recent:";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

const KINDS = new Set<PaletteKind>(["page", "canvas", "stack", "deck", "project"]);

export function readRecent(workspaceId: string, store: Storage | null = storage()): RecentEntry[] {
  try {
    const raw = store?.getItem(KEY_PREFIX + workspaceId);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (e): e is RecentEntry =>
          !!e && typeof e === "object" && KINDS.has((e as RecentEntry).kind) && typeof (e as RecentEntry).id === "string",
      )
      .slice(0, RECENT_LIMIT);
  } catch {
    return [];
  }
}

/** Puts the item first (moving it if it was there already) and keeps the newest 10. */
export function pushRecent(list: readonly RecentEntry[], entry: RecentEntry): RecentEntry[] {
  return [{ kind: entry.kind, id: entry.id }, ...list.filter((e) => e.id !== entry.id)].slice(0, RECENT_LIMIT);
}

export function rememberRecent(workspaceId: string, entry: RecentEntry, store: Storage | null = storage()): RecentEntry[] {
  const next = pushRecent(readRecent(workspaceId, store), entry);
  try {
    store?.setItem(KEY_PREFIX + workspaceId, JSON.stringify(next));
  } catch {
    // Storage blocked or full: the list lasts until reload.
  }
  return next;
}

/** The item a route opens (/n/pag_1 → page pag_1), or null for any other page. */
export function entryFromPath(pathname: string): RecentEntry | null {
  const m = /^\/(n|c|stack|d|project)\/([^/?#]+)/.exec(pathname);
  if (!m) return null;
  const kind = ({ n: "page", c: "canvas", stack: "stack", d: "deck", project: "project" } as const)[
    m[1] as "n" | "c" | "stack" | "d" | "project"
  ];
  return { kind, id: decodeURIComponent(m[2]!) };
}
