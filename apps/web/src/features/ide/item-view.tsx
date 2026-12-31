"use client";

/**
 * One IDE tab's editor: loads the item in the browser and renders the same
 * pane its own page would (minus the back link). Only the active tab of a
 * group is mounted; editors save when they unmount, so switching tabs never
 * loses an edit.
 */
import type { CommentAuthor } from "@octonote/octodraw";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { CanvasPane } from "@/features/canvas";
import { getCanvasClientApi } from "@/features/canvas/api/canvases-client-api";
import type { Canvas } from "@/features/canvas/types";
import { DeckEditor } from "@/features/decks";
import { getDeckClientApi } from "@/features/decks/api/decks-client-api";
import type { Deck } from "@/features/decks/types";
import { NotesPane } from "@/features/notes";
import { getNoteClientApi } from "@/features/notes/api/notes-client-api";
import type { Page } from "@/features/notes/types";
import { StackSplitView } from "@/features/stacks";
import { getStackClientApi } from "@/features/stacks/api/stacks-client-api";
import { useIdeStore, type IdeItem, type IdeKind } from "./ide-store";

export type LoadedItem =
  | { kind: "page"; note: Page }
  | { kind: "canvas"; canvas: Canvas }
  | { kind: "stack"; data: Awaited<ReturnType<typeof getStackClientApi>> }
  | { kind: "deck"; deck: Deck };

async function loadItem(kind: IdeKind, id: string): Promise<LoadedItem> {
  switch (kind) {
    case "page":
      return { kind, note: await getNoteClientApi(id) };
    case "canvas":
      return { kind, canvas: await getCanvasClientApi(id) };
    case "stack":
      return { kind, data: await getStackClientApi(id) };
    case "deck":
      return { kind, deck: await getDeckClientApi(id) };
  }
}

/** The loaded item's title (a stack's is its name). */
export function loadedTitle(item: LoadedItem): string {
  switch (item.kind) {
    case "page":
      return item.note.title;
    case "canvas":
      return item.canvas.title;
    case "stack":
      return item.data.stack.name;
    case "deck":
      return item.deck.title;
  }
}

/**
 * The item's query. Never served from an old cache: a tab that remounts must
 * start from the saved document and revision, or its next save would 409.
 * Others (the tab strip's Share) read it with `enabled: false`.
 */
export function useIdeItemQuery(
  item: Pick<IdeItem, "kind" | "id"> | null,
  enabled = true,
) {
  return useQuery({
    queryKey: ["ide-item", item?.kind, item?.id],
    queryFn: () => loadItem(item!.kind, item!.id),
    enabled: enabled && !!item,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}

export function ItemView({
  item,
  group,
  active,
  user,
}: {
  item: IdeItem;
  group: number;
  /** This tab's group has focus (decks only take window shortcuts then). */
  active: boolean;
  user: CommentAuthor | null;
}) {
  const query = useIdeItemQuery(item);
  const retitle = useIdeStore((s) => s.retitle);
  const closeTab = useIdeStore((s) => s.closeTab);
  const loaded = query.data;

  // Tabs restored from the URL or storage learn their current title here.
  useEffect(() => {
    if (loaded) retitle(item.id, loadedTitle(loaded));
  }, [loaded, item.id, retitle]);

  if (query.isError) {
    return (
      <div className="grid h-full place-items-center p-8">
        <div className="max-w-xs text-center">
          <p className="text-foreground-strong text-sm font-medium">
            This can&apos;t be opened
          </p>
          <p className="text-muted-foreground mt-1 text-sm">
            It may have been deleted, or you no longer have access.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() => closeTab(group, item.id)}
          >
            Close tab
          </Button>
        </div>
      </div>
    );
  }
  // Wait for this mount's own fetch, not data left from before.
  if (!loaded || query.isFetching) {
    return (
      <div className="text-muted-foreground grid h-full place-items-center">
        <Loader2 aria-label="Loading" className="size-4 animate-spin" />
      </div>
    );
  }

  switch (loaded.kind) {
    case "page":
      // The tab strip carries Share.
      return (
        <NotesPane
          note={loaded.note}
          myRole={loaded.note.myRole ?? "viewer"}
          showShare={false}
        />
      );
    case "canvas":
      return (
        <CanvasPane
          canvas={loaded.canvas}
          myRole={loaded.canvas.myRole ?? "viewer"}
          showShare={false}
          user={user}
        />
      );
    case "stack":
      return (
        <StackSplitView
          stack={loaded.data.stack}
          note={loaded.data.note}
          canvas={loaded.data.canvas}
          myRole={loaded.data.stack.myRole ?? "viewer"}
          user={user}
        />
      );
    case "deck":
      return (
        <DeckEditor
          deck={loaded.deck}
          myRole={loaded.deck.myRole ?? "viewer"}
          active={active}
        />
      );
  }
}
