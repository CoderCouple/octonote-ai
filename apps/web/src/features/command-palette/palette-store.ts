"use client";

import { create } from "zustand";

/** Whether the ⌘K palette is open; anything (the sidebar's Search row, a shortcut) can open it. */
export const usePaletteStore = create<{ open: boolean; setOpen(open: boolean): void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

export function openCommandPalette() {
  usePaletteStore.getState().setOpen(true);
}

/** "⌘K" on Apple devices, "Ctrl K" elsewhere. Call after mount (it reads the browser). */
export function paletteShortcutLabel(): string {
  if (typeof navigator === "undefined") return "⌘K";
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K";
}
