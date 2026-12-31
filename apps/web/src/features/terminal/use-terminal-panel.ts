"use client";

/**
 * Whether the terminal panel is showing. The state lives in the IDE store
 * (`terminalOpen` / `toggleTerminal`), so the top bar's Terminal button, the
 * ⌘K palette and Ctrl+` all drive the same panel; the panel stays mounted
 * while hidden so its sessions keep running.
 */
import { useEffect } from "react";
import { useIdeStore } from "@/features/ide/ide-store";

interface TerminalPanelState {
  open: boolean;
  toggle: () => void;
  setOpen: (open: boolean) => void;
}

// Stable references, so selectors returning them never change between renders.
const toggle = () => useIdeStore.getState().toggleTerminal();
const setOpen = (open: boolean) => {
  const ide = useIdeStore.getState();
  if (ide.terminalOpen !== open) ide.toggleTerminal();
};
const view = (s: { terminalOpen: boolean }): TerminalPanelState => ({
  open: s.terminalOpen,
  toggle,
  setOpen,
});

/** Select from the terminal panel's state (a view over the IDE store). */
export function useTerminalPanel<T>(selector: (s: TerminalPanelState) => T): T {
  return useIdeStore((s) => selector(view(s)));
}
useTerminalPanel.getState = (): TerminalPanelState => view(useIdeStore.getState());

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
      toggle();
    };
    // Capture phase, so it works while the terminal itself has focus.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}
