"use client";

/**
 * The agent review card: what Claude Code, Codex, the CLI or an assistant
 * app changed in the items this tab follows, grouped by agent, with Undo per
 * item and "Keep both" (keep the change, dismiss it). Floats at the top right
 * of the page while there's anything to review; editors leave their own
 * "Updated by … · Undo" toast to it while it's shown.
 */
import { Bot, ChevronDown, FileText, Loader2, Shapes, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { agentChangesStore, agentLabel, type AgentChange, type AgentGroup } from "../lib/agent-changes-store";
import { describeCounts } from "../lib/diff";
import { undoAgentChange, useAgentChanges, useFollowAgentChanges, useItemTitle } from "../lib/use-agent-changes";

export function AgentChangesCard({ followIds, className }: { followIds: readonly string[]; className?: string }) {
  useFollowAgentChanges(followIds);
  useEffect(() => agentChangesStore.showCard(), []);
  const { count, groups } = useAgentChanges();
  const [collapsed, setCollapsed] = useState(false);
  if (count === 0) return null;

  return (
    <section
      aria-label="Changes made by agents"
      className={cn(
        "bg-popover text-popover-foreground border-border fixed top-16 right-4 z-40 flex max-h-[min(70vh,560px)] w-[min(360px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border shadow-lg",
        className,
      )}
    >
      <header className="flex items-center gap-2 px-4 py-3">
        <Bot className="text-muted-foreground size-4 shrink-0" aria-hidden />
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
      </header>
      {!collapsed && (
        <div className="border-border min-h-0 overflow-y-auto border-t">
          {groups.map((group) => (
            <AgentGroupSection key={group.key} group={group} />
          ))}
        </div>
      )}
    </section>
  );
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
  const Icon = change.kind === "page" ? FileText : Shapes;
  const summary = change.before
    ? describeCounts(change.counts, change.kind === "page" ? "block" : "item")
    : "Changed before this tab saw it";

  const undo = async () => {
    setBusy(true);
    try {
      await undoAgentChange(change);
    } catch (err) {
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
        <p className="text-muted-foreground truncate text-xs">
          {summary}
          {change.times > 1 ? ` · ${change.times} saves` : ""}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {change.before && (
          <Button size="sm" variant="ghost" className="h-7 px-2" disabled={busy} onClick={() => void undo()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-label="Undoing" /> : "Undo"}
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
          {change.before ? "Keep both" : <X className="size-3.5" aria-label="Dismiss" />}
        </Button>
      </div>
    </li>
  );
}
