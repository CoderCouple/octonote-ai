"use client";

/**
 * Whether the terminal panel is showing. The top bar's Terminal button and
 * Ctrl+` both go through here; the panel stays mounted while hidden so its
 * sessions keep running.
 */
import { useEffect } from "react";
import { create } from "zustand";

interface TerminalPanelState {
  open: boolean;
  toggle: () => void;
  setOpen: (open: boolean) => void;
}

export const useTerminalPanel = create<TerminalPanelState>((set) => ({
  open: false,
  toggle: () => set((s) => ({ open: !s.open })),
  setOpen: (open) => set({ open }),
}));

/** Ctrl+` (on every platform, like other editors) toggles the panel. */
export function isTerminalToggleKey(e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey">) {
  return e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "`" || e.code === "Backquote");
}

/** Listens for Ctrl+` on the window; TerminalPanel calls it, so mount the panel once per page. */
export function useTerminalHotkey() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isTerminalToggleKey(e)) return;
      e.preventDefault();
      e.stopPropagation();
      useTerminalPanel.getState().toggle();
    };
    // Capture phase, so it works while the terminal itself has focus.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}
