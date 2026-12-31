/**
 * The IDE view's state: one or two editor groups side by side, each with its
 * own tabs. An item is open in at most one group (two live editors of the
 * same note would save over each other), so opening it again focuses it.
 * Groups, the focused group and the divider are remembered per workspace in
 * this browser (`hydrate`); everything else lasts until reload.
 */
import { create } from "zustand";

export type IdeKind = "page" | "canvas" | "stack" | "deck";

export interface IdeItem {
  kind: IdeKind;
  id: string;
  title: string;
}

export interface IdeGroup {
  /**
   * Stable for the group's life (kept when the second group moves left), so
   * the view can key by it and an editor isn't remounted by the move.
   */
  id: string;
  tabs: IdeItem[];
  active: string | null;
}

interface IdeState {
  /** One or two groups; the second only exists while it has tabs. */
  groups: IdeGroup[];
  focused: 0 | 1;
  /** True while /ide is on screen (the sidebar then opens items as tabs). */
  mounted: boolean;
  terminalOpen: boolean;
  historyOpen: boolean;
  /** The first group's share of the width when there are two (0.2–0.8). */
  split: number;
  /** The workspace whose tabs these are; null until `hydrate`. */
  workspaceId: string | null;

  openItem(item: IdeItem, opts?: { side?: boolean }): void;
  closeTab(group: number, id: string): void;
  activate(group: number, id: string): void;
  setMounted(v: boolean): void;
  focusGroup(group: number): void;
  /** Updates a tab's title once the item has loaded (or was renamed). */
  retitle(id: string, title: string): void;
  setSplit(ratio: number): void;
  toggleTerminal(): void;
  toggleHistory(): void;
  /** Loads this workspace's remembered tabs; later changes are saved for it. */
  hydrate(workspaceId: string): void;
}

const KINDS = new Set<IdeKind>(["page", "canvas", "stack", "deck"]);
const STORAGE_PREFIX = "octonote:ide:";

let groupSeq = 0;
/** A new group id, unique in this page. */
const newGroupId = () => `grp_${Date.now().toString(36)}${(groupSeq++).toString(36)}`;
const emptyGroup = (): IdeGroup => ({ id: newGroupId(), tabs: [], active: null });

/** The kind an id belongs to, from its prefix; null for anything the IDE can't open. */
export function kindOfId(id: string): IdeKind | null {
  if (id.startsWith("pag_")) return "page";
  if (id.startsWith("cnv_")) return "canvas";
  if (id.startsWith("stk_") || id.startsWith("prj_")) return "stack";
  if (id.startsWith("dck_")) return "deck";
  return null;
}

const clampSplit = (r: number) =>
  Number.isFinite(r) ? Math.min(0.8, Math.max(0.2, r)) : 0.5;

/** Drops empty groups after the first, and keeps `focused` pointing at a real group. */
function tidy(
  groups: IdeGroup[],
  focused: number,
): { groups: IdeGroup[]; focused: 0 | 1 } {
  let next = groups.filter((g, i) => i === 0 || g.tabs.length > 0);
  // The first group emptied while the second still has tabs: the second moves left.
  if (next.length === 2 && next[0]!.tabs.length === 0) {
    next = [next[1]!];
    focused = 0;
  }
  if (next.length === 0) next = [emptyGroup()];
  return { groups: next, focused: Math.min(focused, next.length - 1) as 0 | 1 };
}

/** The group without `id`, and the tab that should be active there instead. */
function withoutTab(group: IdeGroup, id: string): IdeGroup {
  const at = group.tabs.findIndex((t) => t.id === id);
  if (at < 0) return group;
  const tabs = group.tabs.filter((t) => t.id !== id);
  let active = group.active;
  if (active === id) active = (tabs[at] ?? tabs[at - 1])?.id ?? null;
  return { ...group, tabs, active };
}

/** Adds `item` right after the group's active tab and makes it active. */
function withTab(group: IdeGroup, item: IdeItem): IdeGroup {
  const at = group.tabs.findIndex((t) => t.id === group.active);
  const tabs = [...group.tabs];
  tabs.splice(at < 0 ? tabs.length : at + 1, 0, item);
  return { ...group, tabs, active: item.id };
}

/** Reads what was remembered for a workspace; anything malformed is ignored. */
export function readSaved(
  workspaceId: string,
): Pick<IdeState, "groups" | "focused" | "split"> | null {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + workspaceId);
    if (!raw) return null;
    const data = JSON.parse(raw) as {
      groups?: unknown;
      focused?: unknown;
      split?: unknown;
    };
    if (!Array.isArray(data.groups)) return null;
    const groups: IdeGroup[] = data.groups.slice(0, 2).map((g: unknown) => {
      const group = (g ?? {}) as { id?: unknown; tabs?: unknown; active?: unknown };
      const tabs = (Array.isArray(group.tabs) ? group.tabs : [])
        .filter(
          (t): t is IdeItem =>
            !!t &&
            typeof (t as IdeItem).id === "string" &&
            KINDS.has((t as IdeItem).kind) &&
            typeof (t as IdeItem).title === "string",
        )
        .map((t) => ({ kind: t.kind, id: t.id, title: t.title }));
      const active = tabs.some((t) => t.id === group.active)
        ? (group.active as string)
        : (tabs[0]?.id ?? null);
      // Saved before groups had ids: make one.
      const id = typeof group.id === "string" && group.id ? group.id : newGroupId();
      return { id, tabs, active };
    });
    // Two groups can't share an id (hand-edited storage).
    if (groups.length === 2 && groups[0]!.id === groups[1]!.id) groups[1]!.id = newGroupId();
    const t = tidy(groups, data.focused === 1 ? 1 : 0);
    return {
      ...t,
      split: clampSplit(typeof data.split === "number" ? data.split : 0.5),
    };
  } catch {
    return null;
  }
}

function save(state: IdeState) {
  if (!state.workspaceId) return;
  try {
    localStorage.setItem(
      STORAGE_PREFIX + state.workspaceId,
      JSON.stringify({
        groups: state.groups,
        focused: state.focused,
        split: state.split,
      }),
    );
  } catch {
    // Storage blocked or full: the tabs last until reload.
  }
}

export const useIdeStore = create<IdeState>()((set, get) => ({
  groups: [emptyGroup()],
  focused: 0,
  mounted: false,
  terminalOpen: false,
  historyOpen: false,
  split: 0.5,
  workspaceId: null,

  openItem(item, opts) {
    const { groups, focused } = get();
    const home = groups.findIndex((g) => g.tabs.some((t) => t.id === item.id));
    const target = opts?.side
      ? groups.length === 1
        ? 1
        : focused === 0
          ? 1
          : 0
      : home >= 0
        ? home
        : focused;
    // Already open where it should be: just bring it forward (and freshen the title).
    if (home === target) {
      const next = groups.map((g, i) =>
        i === target
          ? {
              ...g,
              tabs: g.tabs.map((t) =>
                t.id === item.id && item.title
                  ? { ...t, title: item.title }
                  : t,
              ),
              active: item.id,
            }
          : g,
      );
      set({ groups: next, focused: target as 0 | 1 });
      return;
    }
    // Opening side by side moves it out of the group it was in.
    const next = groups.map((g) => withoutTab(g, item.id));
    if (target >= next.length) next.push(emptyGroup());
    const kept =
      home >= 0 ? groups[home]!.tabs.find((t) => t.id === item.id)! : null;
    next[target] = withTab(next[target]!, {
      ...item,
      title: item.title || kept?.title || "",
    });
    // A group the move emptied goes away; keep focus on the tab just opened.
    const emptied = next.findIndex(
      (g, i) => i !== target && g.tabs.length === 0,
    );
    const t = tidy(
      next,
      emptied >= 0 && emptied < target ? target - 1 : target,
    );
    set(t);
  },

  closeTab(group, id) {
    const { groups, focused } = get();
    if (!groups[group]) return;
    const next = groups.map((g, i) => (i === group ? withoutTab(g, id) : g));
    set(tidy(next, focused));
  },

  activate(group, id) {
    const { groups } = get();
    if (!groups[group]?.tabs.some((t) => t.id === id)) return;
    set({
      groups: groups.map((g, i) => (i === group ? { ...g, active: id } : g)),
      focused: group as 0 | 1,
    });
  },

  setMounted(v) {
    set({ mounted: v });
  },

  focusGroup(group) {
    if (group === 0 || (group === 1 && get().groups.length === 2))
      set({ focused: group as 0 | 1 });
  },

  retitle(id, title) {
    const { groups } = get();
    if (
      !groups.some((g) => g.tabs.some((t) => t.id === id && t.title !== title))
    )
      return;
    set({
      groups: groups.map((g) => ({
        ...g,
        tabs: g.tabs.map((t) => (t.id === id ? { ...t, title } : t)),
      })),
    });
  },

  setSplit(ratio) {
    set({ split: clampSplit(ratio) });
  },

  toggleTerminal() {
    set({ terminalOpen: !get().terminalOpen });
  },

  toggleHistory() {
    set({ historyOpen: !get().historyOpen });
  },

  hydrate(workspaceId) {
    if (get().workspaceId === workspaceId) return;
    const saved = readSaved(workspaceId);
    set({
      workspaceId,
      groups: saved?.groups ?? [emptyGroup()],
      focused: saved?.focused ?? 0,
      split: saved?.split ?? 0.5,
    });
  },
}));

// Remember the tabs whenever they change (per workspace, this browser only).
useIdeStore.subscribe((state, prev) => {
  if (
    state.workspaceId &&
    (state.groups !== prev.groups ||
      state.focused !== prev.focused ||
      state.split !== prev.split ||
      state.workspaceId !== prev.workspaceId)
  ) {
    save(state);
  }
});

/** True while the IDE view is on screen. */
export function useIdeMounted(): boolean {
  return useIdeStore((s) => s.mounted);
}

/** The focused group's active tab, or null. */
export function selectFocusedItem(
  s: Pick<IdeState, "groups" | "focused">,
): IdeItem | null {
  const g = s.groups[s.focused];
  return g?.tabs.find((t) => t.id === g.active) ?? null;
}
