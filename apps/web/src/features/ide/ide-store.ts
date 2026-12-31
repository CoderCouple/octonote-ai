"use client";

/**
 * MINIMAL stand-in for the IDE store (the ide-core builder owns the real one,
 * which replaces this file at merge). Same contract: tabs in one or two editor
 * groups, plus the terminal and history panels' open state.
 */
import { create } from "zustand";

export type IdeKind = "page" | "canvas" | "stack" | "deck";

export interface IdeItem {
  kind: IdeKind;
  id: string;
  title: string;
}

interface IdeGroup {
  tabs: IdeItem[];
  active: string | null;
}

interface IdeState {
  groups: IdeGroup[];
  focused: 0 | 1;
  mounted: boolean;
  terminalOpen: boolean;
  historyOpen: boolean;
  openItem(item: IdeItem, opts?: { side?: boolean }): void;
  closeTab(group: number, id: string): void;
  activate(group: number, id: string): void;
  setMounted(v: boolean): void;
  toggleTerminal(): void;
  toggleHistory(): void;
}

export const useIdeStore = create<IdeState>((set) => ({
  groups: [{ tabs: [], active: null }],
  focused: 0,
  mounted: false,
  terminalOpen: false,
  historyOpen: false,
  openItem: (item, opts) =>
    set((s) => {
      const groups = s.groups.map((g) => ({ ...g, tabs: [...g.tabs] }));
      let target: 0 | 1 = s.focused;
      if (opts?.side) {
        target = s.focused === 0 ? 1 : 0;
        if (!groups[target]) groups[target] = { tabs: [], active: null };
      }
      const group = groups[target]!;
      if (!group.tabs.some((t) => t.id === item.id)) group.tabs.push(item);
      group.active = item.id;
      return { groups, focused: target };
    }),
  closeTab: (index, id) =>
    set((s) => {
      const groups = s.groups.map((g, i) => {
        if (i !== index) return g;
        const tabs = g.tabs.filter((t) => t.id !== id);
        return { tabs, active: g.active === id ? (tabs.at(-1)?.id ?? null) : g.active };
      });
      // An emptied second group closes.
      const kept = groups.length === 2 && groups[1]!.tabs.length === 0 ? [groups[0]!] : groups;
      return { groups: kept, focused: kept.length === 1 ? 0 : s.focused };
    }),
  activate: (index, id) =>
    set((s) => ({
      groups: s.groups.map((g, i) => (i === index ? { ...g, active: id } : g)),
      focused: index === 1 ? 1 : 0,
    })),
  setMounted: (mounted) => set({ mounted }),
  toggleTerminal: () => set((s) => ({ terminalOpen: !s.terminalOpen })),
  toggleHistory: () => set((s) => ({ historyOpen: !s.historyOpen })),
}));

export function useIdeMounted(): boolean {
  return useIdeStore((s) => s.mounted);
}
