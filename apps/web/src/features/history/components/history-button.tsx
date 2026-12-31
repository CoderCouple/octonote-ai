"use client";

import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The tab strip's History toggle: a soft button, tinted while the drawer is open. Icon-only on small screens. */
export function HistoryButton({
  open,
  onClick,
  className,
}: {
  open: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-label="History"
      aria-pressed={open}
      onClick={onClick}
      className={cn(
        "h-8 gap-1.5 rounded-lg px-2 text-sm font-normal sm:px-2.5",
        open ? "bg-accent text-foreground-strong font-medium" : "text-muted-foreground hover:text-foreground-strong",
        className,
      )}
    >
      <History className="size-4" />
      <span className="hidden sm:inline">History</span>
    </Button>
  );
}
