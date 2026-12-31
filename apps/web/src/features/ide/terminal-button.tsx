"use client";

import { SquareTerminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useIdeMounted, useIdeStore } from "./ide-store";

/** The top bar's Terminal button; only there while the IDE view is open. */
export function IdeTerminalButton() {
  const mounted = useIdeMounted();
  const open = useIdeStore((s) => s.terminalOpen);
  const toggle = useIdeStore((s) => s.toggleTerminal);
  if (!mounted) return null;
  return (
    <Button
      variant={open ? "secondary" : "ghost"}
      size="sm"
      className="h-8 gap-1.5"
      onClick={toggle}
      aria-pressed={open}
      title="Terminal"
    >
      <SquareTerminal className="size-4" />
      <span className="max-sm:hidden">Terminal</span>
    </Button>
  );
}
