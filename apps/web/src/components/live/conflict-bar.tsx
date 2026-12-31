"use client";

import { Button } from "@/components/ui/button";

/**
 * Shown over an editor when the item changed elsewhere while there were
 * unsaved edits here. Saving pauses until the person picks a side.
 */
export function ConflictBar({
  what,
  by,
  onKeepMine,
  onLoadTheirs,
}: {
  what: "note" | "canvas" | "deck";
  by: string;
  onKeepMine: () => void;
  onLoadTheirs: () => void;
}) {
  return (
    <div
      role="alert"
      className="bg-popover text-popover-foreground border-border absolute top-3 left-1/2 z-30 flex w-[min(560px,calc(100%-2rem))] -translate-x-1/2 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-3 text-sm shadow-lg"
    >
      <p className="min-w-0 flex-1 basis-60">
        <span className="text-foreground-strong font-medium">{by}</span> changed this {what} while you were editing.
        Your edits aren&apos;t saved yet.
      </p>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={onLoadTheirs}>
          Load their version
        </Button>
        <Button size="sm" onClick={onKeepMine}>
          Keep mine
        </Button>
      </div>
    </div>
  );
}
