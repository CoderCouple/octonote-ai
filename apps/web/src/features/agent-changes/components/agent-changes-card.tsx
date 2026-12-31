"use client";

/**
 * The agent review card: what Claude Code, Codex, the CLI or an assistant
 * app changed in the items this tab follows, grouped by agent, with Undo per
 * item and "Keep both" (keep the change, dismiss it). Floats at the top right
 * below the tab strip while there's anything to review (docked at the bottom,
 * collapsed, on phones); editors leave their own "Updated by … · Undo" toast
 * to it while it's shown, so it announces new changes itself (a polite live
 * region). Escape collapses it.
 */
import { Bot, ChevronDown, FileText, Loader2, Shapes, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  agentChangesStore,
  agentLabel,
  ChangedSinceError,
  type AgentChange,
  type AgentGroup,
} from "../lib/agent-changes-store";
import { describeCounts } from "../lib/diff";
import { undoAgentChange, useAgentChanges, useFollowAgentChanges, useItemTitle } from "../lib/use-agent-changes";

/** Below Tailwind's `sm`: the card docks at the bottom and starts collapsed. */
const NARROW_QUERY = "(max-width: 639px)";

export function AgentChangesCard({ followIds, className }: { followIds: readonly string[]; className?: string }) {
  useFollowAgentChanges(followIds);
  useEffect(() => agentChangesStore.showCard(), []);
  const { count, groups, pending } = useAgentChanges();
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia?.(NARROW_QUERY).matches) setCollapsed(true);
  }, []);
  const announcement = useAnnouncement(pending);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || collapsed) return;
    e.stopPropagation();
    setCollapsed(true);
  };

  return (
    <>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {count > 0 && (
        <section
          aria-label="Changes made by agents"
          onKeyDown={onKeyDown}
          className={cn(
            // Placed in the IDE area's overlay layer (IdeShell), not the window, so it never covers the chat panel.
            "bg-popover text-popover-foreground border-border absolute z-40 flex flex-col overflow-hidden rounded-xl border shadow-lg",
            // Phones: docked at the bottom, clear of the title and first lines.
            "inset-x-4 bottom-4 max-h-[60%]",
            // Wider: top right, below the 48px tab strip.
            "sm:inset-x-auto sm:top-14 sm:right-4 sm:bottom-auto sm:max-h-[min(70%,560px)] sm:w-[min(360px,calc(100%-2rem))]",
            className,
          )}
        >
          <header className="flex items-center gap-1 py-2 pr-2 pl-4">
            <Bot className="text-muted-foreground mr-1 size-4 shrink-0" aria-hidden />
            <h2 className="text-foreground-strong min-w-0 flex-1 truncate text-sm font-medium">
              {count === 1 ? "1 change to review" : `${count} changes to review`}
            </h2>
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-expanded={!collapsed}
              aria-label={collapsed ? "Show changes" : "Hide changes"}
              className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-md p-1 transition-colors"
            >
              <ChevronDown className={cn("size-4 transition-transform", collapsed && "-rotate-90")} />
            </button>
            <button
              type="button"
              onClick={() => agentChangesStore.dismissAll()}
              aria-label="Keep all changes and close"
              title="Keep all and close"
              className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-md p-1 transition-colors"
            >
              <X className="size-4" />
            </button>
          </header>
          {!collapsed && (
            <div className="border-border min-h-0 overflow-y-auto border-t">
              {groups.map((group) => (
                <AgentGroupSection key={group.key} group={group} />
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}

/**
 * "Claude Code for Sunil changed “Roadmap”: 2 blocks added" for the newest
 * change (a new entry, or one with more saves folded in).
 */
function useAnnouncement(pending: ReadonlyMap<string, AgentChange>): string {
  const seen = useRef(new Map<string, number>());
  const [message, setMessage] = useState("");
  useEffect(() => {
    let latest: AgentChange | null = null;
    for (const change of pending.values()) {
      const known = seen.current.get(change.id);
      if ((known === undefined || known < change.revision) && (!latest || change.at > latest.at)) latest = change;
    }
    seen.current = new Map([...pending.values()].map((c) => [c.id, c.revision]));
    if (!latest) return;
    const title = agentChangesStore.title(latest.id) || (latest.kind === "page" ? "a note" : "a canvas");
    const what = latest.before ? `: ${describeCounts(latest.counts, latest.kind === "page" ? "block" : "item")}` : "";
    setMessage(`${agentLabel(latest.origin)} changed “${title}”${what}`);
  }, [pending]);
  return message;
}

function AgentGroupSection({ group }: { group: AgentGroup }) {
  return (
    <div className="border-border border-b px-2 py-2 last:border-b-0">
      <div className="flex items-center gap-2 px-2 py-1">
        <p className="text-muted-foreground min-w-0 flex-1 truncate text-xs font-medium">{agentLabel(group.origin)}</p>
        {group.changes.length > 1 && (
          <button
            type="button"
            onClick={() => agentChangesStore.dismissGroup(group.key)}
            className="text-muted-foreground hover:text-foreground text-xs transition-colors"
          >
            Keep all
          </button>
        )}
      </div>
      <ul className="flex flex-col">
        {group.changes.map((change) => (
          <AgentChangeRow key={change.id} change={change} />
        ))}
      </ul>
    </div>
  );
}

function AgentChangeRow({ change }: { change: AgentChange }) {
  const title = useItemTitle(change.id);
  const [busy, setBusy] = useState(false);
  /** Changed again since the agent: the revision the person can confirm an Undo over. */
  const [confirmRevision, setConfirmRevision] = useState<number | null>(null);
  // A newer agent change makes it a different question.
  useEffect(() => setConfirmRevision(null), [change.revision]);
  const Icon = change.kind === "page" ? FileText : Shapes;
  const counts = describeCounts(change.counts, change.kind === "page" ? "block" : "item");
  const canUndo = !!change.before && !change.editedSince;
  const summary = !change.before
    ? "Changed before this tab saw it"
    : change.editedSince
      ? `${counts} · You've edited it since`
      : confirmRevision !== null
        ? "Changed again since. Open it to review"
        : counts;

  const undo = async () => {
    setBusy(true);
    try {
      await undoAgentChange(change, confirmRevision ?? undefined);
    } catch (err) {
      if (err instanceof ChangedSinceError) {
        // Unsaved edits in the open editor (the row now says so), or saved again elsewhere: ask first.
        if (err.revision !== null) setConfirmRevision(err.revision);
        return;
      }
      console.error("Undo of an agent change failed", err);
      toast.error("Couldn't undo that change. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="hover:bg-muted/60 group flex items-start gap-2.5 rounded-lg px-2 py-2 transition-colors">
      <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-foreground truncate text-sm">{title || (change.kind === "page" ? "Untitled note" : "Untitled canvas")}</p>
        <p className="text-muted-foreground truncate text-xs" title={summary}>
          {summary}
          {change.times > 1 && confirmRevision === null ? ` · ${change.times} saves` : ""}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {canUndo && (
          <Button size="sm" variant="ghost" className="h-7 px-2" disabled={busy} onClick={() => void undo()}>
            {busy ? (
              <Loader2 className="size-3.5 animate-spin" aria-label="Undoing" />
            ) : confirmRevision !== null ? (
              "Undo anyway"
            ) : (
              "Undo"
            )}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="text-muted-foreground h-7 px-2"
          disabled={busy}
          onClick={() => agentChangesStore.dismiss(change.id)}
          title="Keep this change and dismiss it"
        >
          {canUndo ? "Keep both" : <X className="size-3.5" aria-label="Dismiss" />}
        </Button>
      </div>
    </li>
  );
}
