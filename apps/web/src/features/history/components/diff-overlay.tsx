"use client";

/**
 * What changed, shown on the page: while a version or revision is selected
 * in History, the editor area shows that item read-only with the changes
 * since marked (added = tinted with a hairline on the left, removed = struck
 * through), under an "Exit preview" bar. The drawer keeps the list and
 * Restore. Sits in the IDE's overlay layer, left of the drawer; where the
 * two don't fit side by side the drawer's own preview is enough.
 */
import { Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { diffStats, type DiffOp } from "../lib/diff";
import type { RevisedKind } from "../types";

export interface PagePreview {
  /** "Change 12", "Before the launch"… */
  title: string;
  /** One per item shown (a stack has its note and its canvas). */
  sections: { key: string; part: string | null; kind: RevisedKind; ops: DiffOp[] }[];
  /** Back to the list (what "Exit preview" does). */
  exit: () => void;
}

export function DiffOverlay({ preview, className }: { preview: PagePreview; className?: string }) {
  return (
    <section
      aria-label="Preview of an earlier version"
      className={cn(
        "bg-background border-border absolute top-[3.75rem] bottom-3 left-3 z-30 flex flex-col overflow-hidden rounded-xl border shadow-md",
        "right-3 @min-[820px]/ide:right-[calc(420px+1.5rem)] @max-[820px]/ide:hidden",
        className,
      )}
    >
      <div className="bg-accent border-border flex items-center gap-2 border-b px-4 py-2">
        <Eye className="text-muted-foreground size-4 shrink-0" aria-hidden />
        <p className="text-foreground-strong min-w-0 flex-1 truncate text-sm">
          Previewing <span className="font-medium">{preview.title}</span>
          <span className="text-muted-foreground"> · read-only, changes since then marked</span>
        </p>
        <Button size="sm" variant="outline" className="h-7 shrink-0 rounded-lg" onClick={preview.exit}>
          Exit preview
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-6">
          {preview.sections.map((s) => {
            const stats = diffStats(s.ops);
            return (
              <article key={s.key} className="flex flex-col gap-2">
                <h3 className="text-muted-foreground text-xs font-medium">
                  {s.part ? `${s.part} · ` : ""}
                  {stats.added || stats.removed ? `Since then: ${stats.added} added · ${stats.removed} removed` : "Same as now"}
                </h3>
                <div className={cn("text-sm leading-relaxed", s.kind === "page" && "font-serif text-base")}>
                  {s.ops.length === 0 ? (
                    <p className="text-muted-foreground font-sans text-sm">Empty</p>
                  ) : (
                    s.ops.map((op, i) => (
                      <div
                        key={i}
                        className={cn(
                          "-mx-2 rounded px-2 py-0.5 break-words whitespace-pre-wrap",
                          op.type === "added" && "bg-accent text-foreground-strong border-foreground-subtle rounded-l-none border-l-2",
                          op.type === "removed" && "text-muted-foreground line-through",
                        )}
                      >
                        {op.type !== "same" ? (
                          <span className="sr-only">{op.type === "added" ? "Added since: " : "Removed since: "}</span>
                        ) : null}
                        {op.text}
                      </div>
                    ))
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
