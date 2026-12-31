"use client";

/**
 * The IDE view with its panels filled in: the terminal (features/terminal)
 * at the bottom, the History drawer (features/history) on the right and the
 * agent review card (features/agent-changes) floating over the editors. All
 * three follow the focused tab; their open state lives in the IDE store.
 */
import type { CommentAuthor } from "@octonote/octodraw";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { AgentChangesCard } from "@/features/agent-changes";
import { DiffOverlay, HistoryDrawer, type PagePreview } from "@/features/history";
import { TerminalPanel } from "@/features/terminal";
import { clientApi } from "@/lib/api/client-fetch";
import { cn } from "@/lib/utils";
import { IdeShell } from "./ide-shell";
import { selectFocusedItem, useIdeStore, type IdeItem } from "./ide-store";
import { useIdeItemQuery, type LoadedItem } from "./item-view";

export function IdeWorkbench({
  workspaceId,
  user,
}: {
  workspaceId: string;
  user: CommentAuthor | null;
}) {
  const focused = useIdeStore(selectFocusedItem);
  const historyOpen = useIdeStore((s) => s.historyOpen);
  const toggleHistory = useIdeStore((s) => s.toggleHistory);
  const toggleTerminal = useIdeStore((s) => s.toggleTerminal);
  const groups = useIdeStore((s) => s.groups);
  const project = useFocusedProject(focused);
  const [preview, setPreview] = useState<PagePreview | null>(null);

  // The agent card follows every open note and canvas (decks it skips), plus the focused stack's pair.
  const loaded = useIdeItemQuery(focused, false).data;
  const followIds = useMemo(() => {
    const ids = new Set<string>();
    for (const g of groups)
      for (const t of g.tabs) if (t.kind === "page" || t.kind === "canvas") ids.add(t.id);
    if (loaded?.kind === "stack") {
      if (loaded.data.stack.noteId) ids.add(loaded.data.stack.noteId);
      if (loaded.data.stack.canvasId) ids.add(loaded.data.stack.canvasId);
    }
    return [...ids].sort();
  }, [groups, loaded]);

  return (
    <IdeShell
      workspaceId={workspaceId}
      user={user}
      terminal={
        <TerminalPanel
          workspaceId={workspaceId}
          project={project}
          onClose={toggleTerminal}
        />
      }
      history={
        historyOpen ? (
          <>
            {/* The selected version, read-only on the page with what changed marked. */}
            {preview ? <DiffOverlay preview={preview} /> : null}
            <HistoryDrawer
              // A fresh drawer per item, so a selection never outlives its tab.
              key={focused ? `${focused.kind}:${focused.id}` : "none"}
              projectId={project?.id ?? null}
              item={focused ? { kind: focused.kind, id: focused.id, title: focused.title } : null}
              onClose={toggleHistory}
              onPreviewChange={setPreview}
            />
          </>
        ) : null
      }
      agentCard={
        <AgentChangesCard
          followIds={followIds}
          // While History is open: left of the drawer where both fit (sizes from the IDE
          // area, not the window); where they don't, the card waits until History closes.
          className={cn(historyOpen && "@min-[820px]/ide:right-[calc(420px+1.5rem)]! @max-[820px]/ide:hidden!")}
        />
      }
    />
  );
}

/** The project the item sits in: directly, or through its stack. */
function projectIdOf(item: LoadedItem): { projectId: string | null; stackId: string | null } {
  switch (item.kind) {
    case "page":
      return { projectId: item.note.projectId, stackId: item.note.stackId };
    case "canvas":
      return { projectId: item.canvas.projectId, stackId: item.canvas.stackId };
    case "stack":
      return { projectId: item.data.stack.projectId, stackId: null };
    case "deck":
      return { projectId: item.deck.projectId, stackId: null };
  }
}

/** The focused tab's project as `{ id, name }`, or null for a standalone item. */
function useFocusedProject(item: IdeItem | null): { id: string; name: string } | null {
  const loaded = useIdeItemQuery(item, false).data;
  const direct = loaded ? projectIdOf(loaded) : null;
  // A stack's own note or canvas has no project of its own: its stack has.
  const viaStack = useQuery({
    queryKey: ["ide-stack-project", direct?.stackId],
    queryFn: () => clientApi.get<{ projectId: string | null }>(`/stacks/${direct!.stackId}`),
    enabled: !!direct && !direct.projectId && !!direct.stackId,
    staleTime: 60_000,
  });
  const projectId = direct?.projectId ?? viaStack.data?.projectId ?? null;
  // Same key and shape as the History drawer's, so the two share one fetch.
  const summary = useQuery({
    queryKey: ["projects", projectId, "summary"],
    queryFn: () => clientApi.get<{ project: { name: string } }>(`/projects/${projectId}`),
    enabled: !!projectId,
    staleTime: 60_000,
  });
  if (!projectId) return null;
  return { id: projectId, name: summary.data?.project.name ?? "" };
}
