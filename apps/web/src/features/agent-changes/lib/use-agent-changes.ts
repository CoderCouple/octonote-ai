"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { getCanvasClientApi, updateCanvasClientApi } from "@/features/canvas/api/canvases-client-api";
import { getNoteClientApi, updateNoteClientApi } from "@/features/notes/api/notes-client-api";
import { followLive } from "@/lib/live/live-hub";
import {
  agentChangesStore as store,
  groupChanges,
  isAgentOrigin,
  type AgentChange,
  type AgentChangeKind,
  type ItemContent,
} from "./agent-changes-store";
import { restoreChange } from "./restore";

const EMPTY = new Map<string, AgentChange>();

/** Pending agent changes in this tab: `count` for a badge, `groups` for the card. */
export function useAgentChanges() {
  const pending = useSyncExternalStore(store.subscribe, store.getPending, () => EMPTY);
  const groups = useMemo(() => groupChanges(pending.values()), [pending]);
  return { count: pending.size, groups };
}

/** Re-renders when titles arrive. */
export function useItemTitle(id: string): string | undefined {
  return useSyncExternalStore(store.subscribe, () => store.title(id), () => undefined);
}

export function kindOfId(id: string): AgentChangeKind | null {
  if (id.startsWith("pag_")) return "page";
  if (id.startsWith("cnv_")) return "canvas";
  return null; // decks aren't reviewed here yet
}

async function fetchItem(id: string, kind: AgentChangeKind): Promise<ItemContent & { revision: number; title: string }> {
  if (kind === "page") {
    const page = await getNoteClientApi(id);
    return { document: page.document, contentMd: page.contentMd, revision: page.revision, title: page.title };
  }
  const canvas = await getCanvasClientApi(id);
  return { document: canvas.document, revision: canvas.revision, title: canvas.title };
}

async function refreshSnapshot(id: string, kind: AgentChangeKind) {
  try {
    const item = await fetchItem(id, kind);
    store.setTitle(id, item.title);
    // An editor opened meanwhile: it reports from here on.
    if (!store.restorer(id)) store.setSnapshot(id, item);
  } catch {
    // No access any more, or offline: changes to it just can't be undone here.
  }
}

/**
 * Follows `ids` for agent changes the editors here don't load themselves
 * (items not open in this tab). Editors report their own (see the store).
 */
export function useFollowAgentChanges(ids: readonly string[]) {
  const key = ids.join(",");
  useEffect(() => {
    const followed = key ? key.split(",") : [];
    const offs: (() => void)[] = [];
    for (const id of followed) {
      const kind = kindOfId(id);
      if (!kind) continue;
      if (!store.snapshot(id) || !store.title(id)) void refreshSnapshot(id, kind);
      offs.push(
        followLive(id, (change) => {
          const content = change.fields.includes("document") || change.fields.includes("contentMd");
          if (!content || change.revision === null) return;
          if (store.restorer(id)) return; // the open editor reports it
          const snap = store.snapshot(id);
          if (snap && change.revision <= snap.revision) return;
          if (!isAgentOrigin(change.origin)) {
            store.dismiss(id);
            void refreshSnapshot(id, kind);
            return;
          }
          // Only a snapshot from just before this change is a true "before".
          const before = snap && snap.revision === change.revision - 1 ? snap : null;
          void fetchItem(id, kind)
            .then((latest) => {
              store.setTitle(id, latest.title);
              store.reportRemoteApply({
                id,
                kind,
                origin: change.origin,
                before,
                after: latest,
                revision: latest.revision,
                at: change.at,
              });
            })
            .catch(() => undefined);
        }),
      );
    }
    // An editor for a followed item closed: its last saves came from this tab, so read it again.
    const followedSet = new Set(followed);
    offs.push(
      store.onEditorClosed((id) => {
        const kind = kindOfId(id);
        if (kind && followedSet.has(id)) setTimeout(() => void refreshSnapshot(id, kind), 2000);
      }),
    );
    return () => offs.forEach((off) => off());
  }, [key]);
}

/** Undo one change; resolves when it's saved (or handed to the open editor). */
export async function undoAgentChange(change: AgentChange) {
  const revision = await restoreChange(change, {
    restorer: store.restorer(change.id),
    save: (c, before, baseRevision) =>
      c.kind === "page"
        ? updateNoteClientApi(c.id, {
            document: before.document,
            ...(before.contentMd !== undefined ? { contentMd: before.contentMd } : {}),
            baseRevision,
          })
        : updateCanvasClientApi(c.id, { document: before.document, baseRevision }),
    latestRevision: async (c) => (await fetchItem(c.id, c.kind)).revision,
  });
  if (revision !== null && change.before) store.setSnapshot(change.id, { ...change.before, revision });
  store.dismiss(change.id);
}
