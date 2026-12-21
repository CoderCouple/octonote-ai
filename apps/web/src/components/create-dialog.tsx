"use client";

import { Columns2, FileText, Folder, LayoutGrid, Loader2, Plus, Presentation, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { handlePlanLimit } from "@/features/billing";
import { createResource } from "@/features/library/operations";
import type { ResourceKind } from "@/features/sharing";
import { cn } from "@/lib/utils";

type CreateKind = Extract<ResourceKind, "page" | "canvas" | "stack" | "deck" | "project">;

const CHOICES: { kind: CreateKind; title: string; body: string; icon: LucideIcon }[] = [
  { kind: "page", title: "Note", body: "A document: text, maths, code, diagrams.", icon: FileText },
  { kind: "canvas", title: "Canvas", body: "An infinite board to draw on.", icon: LayoutGrid },
  { kind: "stack", title: "Stack", body: "A note and a canvas side by side.", icon: Columns2 },
  { kind: "deck", title: "Deck", body: "Slides you can present.", icon: Presentation },
  // Fifth tile, full width: a project holds the other four.
  { kind: "project", title: "Project", body: "A folder for notes, canvases, stacks and decks. Share or publish them together.", icon: Folder },
];

/**
 * The top bar's Create button (next to Ask AI): a dialog with the five things
 * you can make. Each creates an "Untitled" item (same calls as the lists' New
 * buttons) and opens it.
 */
export function CreateButton({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<CreateKind | null>(null);

  async function create(kind: CreateKind) {
    setPending(kind);
    try {
      const path = await createResource(kind, workspaceId);
      setOpen(false);
      router.push(path);
    } catch (err) {
      // Free limit reached → the upgrade dialog instead of an error.
      if (handlePlanLimit(err)) setOpen(false);
      else toast.error(err instanceof Error ? err.message : "Couldn't create.");
    } finally {
      setPending(null);
    }
  }

  return (
    <>
      <Button size="sm" className="h-8 gap-1.5" onClick={() => setOpen(true)} title="Create a note, canvas, stack, deck or project">
        <Plus className="size-4" />
        <span className="max-sm:hidden">Create</span>
      </Button>
      <Dialog open={open} onOpenChange={(v) => (pending ? null : setOpen(v))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create</DialogTitle>
            <DialogDescription>Pick what to make. You can rename it once it opens.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2">
            {CHOICES.map(({ kind, title, body, icon: Icon }) => (
              <button
                key={kind}
                type="button"
                disabled={pending !== null}
                onClick={() => create(kind)}
                className={cn(
                  "hover:bg-accent focus-visible:ring-ring flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-60",
                  pending === kind && "bg-accent",
                  kind === "project" && "col-span-2",
                )}
              >
                {pending === kind ? (
                  <Loader2 className="text-muted-foreground size-5 animate-spin" />
                ) : (
                  <Icon className="text-foreground-strong size-5" strokeWidth={1.8} />
                )}
                <span className="text-foreground-strong text-sm font-medium">{title}</span>
                <span className="text-muted-foreground text-xs leading-snug">{body}</span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
