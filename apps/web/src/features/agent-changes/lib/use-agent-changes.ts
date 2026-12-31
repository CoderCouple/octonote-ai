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
  return { count: pending.size, groups, pending };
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
    const snap = store.snapshot(id);
    if (!store.restorer(id) && (!snap || snap.revision <= item.revision)) store.setSnapshot(id, item);
  } catch {
    // No access any more, or offline: changes to it just can't be undone here.
  }
}

const queues = new Map<string, Promise<void>>();

/** Runs `task` after the ones already queued for `id`. */
function queue(id: string, task: () => Promise<void>): Promise<void> {
  const next = (queues.get(id) ?? Promise.resolve()).then(task, task);
  queues.set(id, next);
  void next.finally(() => {
    if (queues.get(id) === next) queues.delete(id);
  });
  return next;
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
          const revision = change.revision;
          if (!content || revision === null) return;
          // One event at a time per item, so each sees the snapshot the one before it left.
          void queue(id, async () => {
            if (store.restorer(id)) return; // the open editor reports it
            const snap = store.snapshot(id);
            if (snap && revision <= snap.revision) return;
            if (!isAgentOrigin(change.origin)) {
              store.dismiss(id);
              await refreshSnapshot(id, kind);
              return;
            }
            // Only a snapshot from just before this change is a true "before".
            const before = snap && snap.revision === revision - 1 ? snap : null;
            try {
              const latest = await fetchItem(id, kind);
              store.setTitle(id, latest.title);
              if (store.restorer(id)) return; // an editor opened meanwhile and reports from here on
              store.reportRemoteApply({
                id,
                kind,
                origin: change.origin,
                before,
                after: latest,
                revision: latest.revision,
                at: change.at,
              });
            } catch {
              // No access any more, or offline.
            }
          });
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

/**
 * Undo one change; resolves when it's saved (or handed to the open editor).
 * Throws ChangedSinceError when it would go over newer work: call again with
 * the error's revision once the person has confirmed.
 */
export async function undoAgentChange(change: AgentChange, confirmedRevision?: number) {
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
  }, confirmedRevision);
  if (revision !== null && change.before) store.setSnapshot(change.id, { ...change.before, revision });
  store.dismiss(change.id);
}
