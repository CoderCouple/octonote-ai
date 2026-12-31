"use client";

/**
 * Autosave that can't overwrite someone else's change, plus live reloads.
 *
 * Saves carry the revision the editor last loaded or saved. When the note
 * changes elsewhere (the CLI, an agent, another tab) the live stream says so:
 * with nothing unsaved here the editor reloads in place and offers Undo; with
 * unsaved edits, or when a save comes back STALE_REVISION, the person picks
 * "Keep mine" or "Load theirs". Nothing is ever dropped without asking.
 */
import { ApiError } from "@octonote/api-client";
import { STALE_REVISION } from "@octonote/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { SaveState } from "@/components/save-indicator";
import { describeOrigin, followLive } from "@/lib/live/live-hub";
import { trackSave } from "@/lib/pending-saves";
import { getNoteClientApi, updateNoteClientApi } from "../api/notes-client-api";

const SAVE_DEBOUNCE_MS = 1200;

/** What the editor needs from BlockNote (kept loose so this file doesn't need its generics). */
interface SyncEditor {
  document: unknown[];
  replaceBlocks: (remove: never, insert: never) => unknown;
  blocksToMarkdownLossy: (blocks: never) => string;
}

export interface NoteConflict {
  /** "Payal", "Sunil via Claude Code"… */
  by: string;
}

const blocksOf = (doc: unknown): unknown[] =>
  doc && typeof doc === "object" && Array.isArray((doc as { blocks?: unknown }).blocks)
    ? (doc as { blocks: unknown[] }).blocks
    : [];

export function useNoteSync({
  pageId,
  editor,
  initialRevision,
  readOnly,
  onSaveStateChange,
}: {
  pageId: string;
  editor: SyncEditor;
  /** Undefined from older pages: saves then go through unchecked, as before. */
  initialRevision: number | undefined;
  readOnly: boolean;
  onSaveStateChange?: (state: SaveState) => void;
}) {
  const revision = useRef(initialRevision);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Local edits not yet saved. */
  const dirty = useRef(false);
  const saving = useRef(false);
  /** The editor has unmounted: a save still owed goes now, not on a timer. */
  const left = useRef(false);
  /** Set while the editor is being filled from the server, so that isn't saved back. */
  const applyingRemote = useRef(false);
  const [conflict, setConflict] = useState<NoteConflict | null>(null);
  const conflictRef = useRef<NoteConflict | null>(null);
  conflictRef.current = conflict;
  const stateCb = useRef(onSaveStateChange);
  stateCb.current = onSaveStateChange;

  const applyRemote = useCallback(
    (doc: unknown, rev: number) => {
      applyingRemote.current = true;
      try {
        const blocks = blocksOf(doc);
        editor.replaceBlocks(editor.document as never, (blocks.length ? blocks : [{ type: "paragraph" }]) as never);
      } finally {
        // BlockNote reports the change synchronously; release after it has.
        setTimeout(() => (applyingRemote.current = false), 0);
      }
      revision.current = rev;
      dirty.current = false;
    },
    [editor],
  );

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current || saving.current || conflictRef.current) return;
    const blocks = editor.document;
    let contentMd = "";
    try {
      contentMd = editor.blocksToMarkdownLossy(blocks as never);
    } catch (err) {
      console.error("Markdown conversion failed", err);
    }
    dirty.current = false;
    saving.current = true;
    stateCb.current?.("saving");
    let ok = false;
    try {
      // Tracked, so a view opening this note next waits for it (lib/pending-saves).
      const saved = await trackSave(
        pageId,
        updateNoteClientApi(pageId, {
          document: { blocks },
          contentMd,
          ...(revision.current !== undefined ? { baseRevision: revision.current } : {}),
        }),
      );
      revision.current = saved.revision;
      ok = true;
      stateCb.current?.("saved");
    } catch (err) {
      dirty.current = true;
      if (err instanceof ApiError && err.code === STALE_REVISION) {
        setConflict((c) => c ?? { by: "Someone" });
        stateCb.current?.("idle");
      } else {
        console.error("Note save failed", err);
        stateCb.current?.("error");
      }
    } finally {
      saving.current = false;
    }
    // Typed again while that save was in flight (right away once the editor has gone).
    if (dirty.current && !conflictRef.current) {
      // (A failed save isn't retried in a loop after leaving.)
      if (!left.current) timer.current = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
      else if (ok) void flush();
    }
  }, [editor, pageId]);

  /** Call from the editor's onChange. */
  const onLocalChange = useCallback(() => {
    if (readOnly || applyingRemote.current) return;
    dirty.current = true;
    if (conflictRef.current) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
  }, [flush, readOnly]);

  // Changes made elsewhere.
  useEffect(() => {
    return followLive(pageId, (change) => {
      const content = change.fields.includes("document") || change.fields.includes("contentMd");
      if (!content || change.revision === null) return;
      if (revision.current !== undefined && change.revision <= revision.current) return;
      const by = describeOrigin(change.origin, null);
      if (dirty.current || saving.current) {
        setConflict({ by });
        return;
      }
      void getNoteClientApi(pageId).then((latest) => {
        // Typed meanwhile: ask instead.
        if (dirty.current) return setConflict({ by });
        const before = editor.document;
        applyRemote(latest.document, latest.revision);
        if (readOnly) return;
        toast(`Updated by ${by}`, {
          action: {
            label: "Undo",
            // Puts the old blocks back as a normal edit, saved on the new revision.
            onClick: () => {
              editor.replaceBlocks(editor.document as never, before as never);
            },
          },
        });
      });
    });
  }, [pageId, editor, applyRemote, readOnly]);

  const keepMine = useCallback(async () => {
    const latest = await getNoteClientApi(pageId);
    revision.current = latest.revision;
    dirty.current = true;
    setConflict(null);
    conflictRef.current = null;
    await flush();
  }, [pageId, flush]);

  const loadTheirs = useCallback(async () => {
    const latest = await getNoteClientApi(pageId);
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    applyRemote(latest.document, latest.revision);
    setConflict(null);
    stateCb.current?.("saved");
  }, [pageId, applyRemote]);

  // Leaving the note: save what's pending instead of dropping it.
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      if (timer.current) void flush();
    };
  }, [flush]);

  return { onLocalChange, conflict, keepMine, loadTheirs };
}
