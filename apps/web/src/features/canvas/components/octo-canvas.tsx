"use client";

import {
  OctoCanvas as Canvas,
  updateItem,
  useCanvasHistory,
  type CanvasChangeMeta,
  type CanvasDocument,
  type CommentAuthor,
  type FigureItem,
  type OctoCanvasHandle,
} from "@octonote/octodraw";
import { ApiError } from "@octonote/api-client";
import { STALE_REVISION, type LiveOrigin } from "@octonote/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ConflictBar } from "@/components/live/conflict-bar";
import { describeOrigin, followLive } from "@/lib/live/live-hub";
import { trackSave } from "@/lib/pending-saves";
import { exportWatermark } from "@/components/made-with-badge";
import type { SaveState } from "@/components/save-indicator";
import { agentChangesStore, ChangedSinceError } from "@/features/agent-changes/lib/agent-changes-store";
import { uploadNoteImage } from "@/features/notes/lib/upload-image";
import {
  getCanvasClientApi,
  listCanvasPeopleClientApi,
  updateCanvasClientApi,
} from "../api/canvases-client-api";
import { autoShape as applyAutoShape } from "../lib/auto-shape";
import { toCanvasDocument } from "../lib/document";
import {
  enableFigureDragOut,
  figureApiId,
  figureItems,
  listCanvasFiguresClientApi,
  syncFigures,
} from "../lib/figures";
import { thumbnailIsStale } from "../constants";
import { CANVAS_THEMES, useCanvasColorScheme } from "../lib/octodraw-theme";
import { rearrangeDocument, type RearrangeDirection } from "../lib/rearrange";
import { uploadCanvasThumbnail } from "../lib/thumbnail";
import { FigureCodePane } from "./figure-code-pane";
import { FigureShareMenu } from "./figure-share-menu";

const SAVE_DEBOUNCE_MS = 1200;
// Thumbnails are expensive (render + upload); refresh them far less often than saves.
const THUMBNAIL_DEBOUNCE_MS = 8000;
// Figure images refresh soon after a save so embeds catch up quickly.
const FIGURE_SYNC_DEBOUNCE_MS = 2500;

/** What the canvas pane's header buttons can do with the editor. */
export interface CanvasEditorApi {
  /** Lays out the selection (or the whole canvas); false when there's nothing to do. */
  rearrange: (direction: RearrangeDirection) => boolean;
  undo: () => void;
  zoomToFit: () => void;
}

export interface OctoCanvasProps {
  canvasId: string;
  initialDocument: unknown;
  /** The canvas's revision `initialDocument` is at; saves are checked against it. */
  initialRevision?: number;
  initialThumbnailUrl?: string | null;
  /** A stack's canvas: its picture is the first figure. */
  inStack?: boolean;
  /** Viewers: no editing, no saving. */
  readOnly?: boolean;
  /** When true, freehand pen strokes snap to clean shapes. */
  autoShape?: boolean;
  onSaveStateChange?: (state: SaveState) => void;
  /** Hands the pane what its header buttons need (Rearrange). */
  onEditor?: (api: CanvasEditorApi) => void;
  /** The signed-in person; comments are posted under their name. */
  user?: CommentAuthor | null;
}

export function OctoCanvas({
  canvasId,
  initialDocument,
  initialRevision,
  initialThumbnailUrl = null,
  inStack = false,
  readOnly = false,
  autoShape = false,
  onSaveStateChange,
  onEditor,
  user,
}: OctoCanvasProps) {
  // The stored document is read once; after that the editor owns it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const initial = useMemo(() => toCanvasDocument(initialDocument), []);
  const history = useCanvasHistory(initial);
  const { doc, change, undo, redo } = history;
  const docRef = useRef(doc);
  docRef.current = doc;
  const colorScheme = useCanvasColorScheme();
  const handle = useRef<OctoCanvasHandle>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<string[]>([]);
  // Who can be @mentioned in comments: everyone with access to the canvas.
  const [people, setPeople] = useState<CommentAuthor[]>();
  const userId = user?.id;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const autoShapeRef = useRef(autoShape);
  autoShapeRef.current = autoShape;

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const thumbTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const figureTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const thumbnailUrl = useRef<string | null>(initialThumbnailUrl);
  // figureId → fingerprint last pushed to the API; null until loaded.
  const knownFigures = useRef<Map<string, string> | null>(null);
  // Figure ids seen on this canvas while it's open (only those may be deleted).
  const ownedFigures = useRef(new Set<string>());
  const onSaveStateRef = useRef(onSaveStateChange);
  onSaveStateRef.current = onSaveStateChange;

  const onChange = useCallback(
    (next: CanvasDocument, meta?: CanvasChangeMeta) => {
      if (readOnly) return;
      change(
        autoShapeRef.current && !meta?.silent
          ? applyAutoShape(docRef.current, next)
          : next,
        meta,
      );
    },
    [change, readOnly],
  );

  const scheduleThumbnail = useCallback(
    (delay = THUMBNAIL_DEBOUNCE_MS) => {
      if (thumbTimer.current) clearTimeout(thumbTimer.current);
      thumbTimer.current = setTimeout(async () => {
        try {
          const url = await uploadCanvasThumbnail(
            docRef.current,
            canvasId,
            thumbnailUrl.current,
            { inStack },
          );
          if (url) thumbnailUrl.current = url;
        } catch (err) {
          // Non-fatal: the reference block falls back to a placeholder.
          console.warn(err);
        }
      }, delay);
    },
    [canvasId, inStack],
  );

  const scheduleFigureSync = useCallback(() => {
    if (!knownFigures.current) return;
    if (figureTimer.current) clearTimeout(figureTimer.current);
    figureTimer.current = setTimeout(async () => {
      try {
        await syncFigures(
          docRef.current,
          canvasId,
          knownFigures.current!,
          ownedFigures.current,
        );
      } catch (err) {
        // Non-fatal: embeds keep the previous picture; the next save retries.
        console.warn("Figure sync failed", err);
      }
    }, FIGURE_SYNC_DEBOUNCE_MS);
  }, [canvasId]);

  // Share needs the figure's row and picture now, not after the next save.
  const prepareFigures = useCallback(async () => {
    if (!knownFigures.current) {
      const figures = await listCanvasFiguresClientApi(canvasId);
      knownFigures.current = new Map(figures.map((f) => [f.id, f.contentHash ?? ""]));
    }
    await syncFigures(docRef.current, canvasId, knownFigures.current, ownedFigures.current);
  }, [canvasId]);
  const figureShare = useCallback(
    (figure: FigureItem) => (
      <FigureShareMenu figureId={figureApiId(canvasId, figure.id)} prepare={prepareFigures} />
    ),
    [canvasId, prepareFigures],
  );

  // The document the API has. Compared against this (not the opened
  // document), so undoing back to how the canvas opened is saved too.
  const savedDoc = useRef(initial);

  // The revision the API's document is at; saves are made on it (see useNoteSync).
  const revision = useRef(initialRevision);
  const saving = useRef(false);
  // The editor has unmounted: an edit still owed is sent at once, not on a timer.
  const left = useRef(false);
  // Changed elsewhere while there were unsaved edits here: saving waits for a choice.
  const [conflict, setConflict] = useState<{ by: string } | null>(null);
  const conflictRef = useRef(conflict);
  conflictRef.current = conflict;
  /** Who made the change the open conflict is about (reported on "Load theirs"). */
  const conflictOrigin = useRef<{ origin: LiveOrigin; at: string } | null>(null);

  /** The last save, made as the editor goes: no thumbnails or figures after it. */
  const saveOnLeave = useCallback(() => {
    if (readOnly || conflictRef.current || docRef.current === savedDoc.current) return;
    void trackSave(
      canvasId,
      updateCanvasClientApi(canvasId, {
        document: docRef.current,
        ...(revision.current !== undefined ? { baseRevision: revision.current } : {}),
      }),
    ).then(() => agentChangesStore.markLocalEdit(canvasId), () => undefined);
  }, [canvasId, readOnly]);

  const save = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (conflictRef.current || saving.current || docRef.current === savedDoc.current) return;
    saving.current = true;
    onSaveStateRef.current?.("saving");
    let ok = false;
    try {
      const sending = docRef.current;
      // Tracked, so a view opening this canvas next waits for it (lib/pending-saves).
      const saved = await trackSave(
        canvasId,
        updateCanvasClientApi(canvasId, {
          document: sending,
          ...(revision.current !== undefined ? { baseRevision: revision.current } : {}),
        }),
      );
      savedDoc.current = sending;
      revision.current = saved.revision;
      ok = true;
      onSaveStateRef.current?.("saved");
      // The person's own edit (never echoed back here): an agent's Undo would now take it too.
      agentChangesStore.markLocalEdit(canvasId);
      scheduleThumbnail();
      scheduleFigureSync();
    } catch (err) {
      if (err instanceof ApiError && err.code === STALE_REVISION) {
        setConflict((c) => c ?? { by: "Someone" });
        onSaveStateRef.current?.("idle");
      } else {
        console.error("Canvas save failed", err);
        onSaveStateRef.current?.("error");
      }
    } finally {
      saving.current = false;
    }
    // Edited again while that save was in flight.
    if (!conflictRef.current && docRef.current !== savedDoc.current) {
      if (!left.current) saveTimer.current = setTimeout(() => void save(), SAVE_DEBOUNCE_MS);
      // (A failed save isn't retried in a loop after leaving.)
      else if (ok) saveOnLeave();
    }
  }, [canvasId, scheduleThumbnail, scheduleFigureSync, saveOnLeave]);

  // Every change (edits, undo, redo) is saved on a debounce.
  useEffect(() => {
    if (readOnly || doc === savedDoc.current || conflictRef.current) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void save(), SAVE_DEBOUNCE_MS);
  }, [doc, readOnly, save]);

  /** Shows the API's document; one undo step, and not saved back. */
  const applyRemote = useCallback(
    (document: unknown, rev: number) => {
      const next = toCanvasDocument(document);
      savedDoc.current = next;
      revision.current = rev;
      change(next);
    },
    [change],
  );

  // Changes made elsewhere: reload in place, or ask when there are unsaved edits.
  useEffect(() => {
    return followLive(canvasId, (event) => {
      if (!event.fields.includes("document") || event.revision === null) return;
      if (revision.current !== undefined && event.revision <= revision.current) return;
      const by = describeOrigin(event.origin, userId ?? null);
      const dirty = () => saving.current || docRef.current !== savedDoc.current;
      // Unsaved edits here: ask, and still list the change on the review card (no Undo from there yet).
      const askFirst = (latest?: { document?: unknown; revision: number }) => {
        setConflict({ by });
        conflictOrigin.current = { origin: event.origin, at: event.at };
        if (readOnly) return;
        const report = (l: { document?: unknown; revision: number }) =>
          agentChangesStore.reportRemoteApply({
            id: canvasId,
            kind: "canvas",
            origin: event.origin,
            before: null,
            after: { document: toCanvasDocument(l.document) },
            revision: l.revision,
            at: event.at,
          });
        if (latest) report(latest);
        else void getCanvasClientApi(canvasId).then(report, () => undefined);
      };
      if (dirty()) return askFirst();
      void getCanvasClientApi(canvasId).then((latest) => {
        if (dirty()) return askFirst(latest);
        const before = docRef.current;
        applyRemote(latest.document, latest.revision);
        if (readOnly) return;
        // Agent changes go to the review card when one is shown, not a toast too.
        const reviewed = agentChangesStore.reportRemoteApply({
          id: canvasId,
          kind: "canvas",
          origin: event.origin,
          before: { document: before },
          after: { document: toCanvasDocument(latest.document) },
          revision: latest.revision,
          at: event.at,
        });
        if (!reviewed) toast(`Updated by ${by}`, { action: { label: "Undo", onClick: () => undo() } });
      });
    });
  }, [canvasId, userId, readOnly, applyRemote, undo]);

  // The review card's Undo puts an old document back through here, as a normal (saved) edit.
  useEffect(() => {
    if (readOnly) return;
    return agentChangesStore.registerRestorer(canvasId, (before) => {
      // Unsaved edits here would be replaced too: refuse, and the card says so.
      if (saving.current || conflictRef.current || docRef.current !== savedDoc.current) {
        agentChangesStore.markLocalEdit(canvasId);
        throw new ChangedSinceError(null);
      }
      change(toCanvasDocument(before.document));
    });
  }, [canvasId, readOnly, change]);

  const keepMine = useCallback(async () => {
    const latest = await getCanvasClientApi(canvasId);
    revision.current = latest.revision;
    setConflict(null);
    conflictRef.current = null;
    conflictOrigin.current = null;
    await save();
  }, [canvasId, save]);

  const loadTheirs = useCallback(async () => {
    const latest = await getCanvasClientApi(canvasId);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    setConflict(null);
    conflictRef.current = null;
    const before = docRef.current;
    applyRemote(latest.document, latest.revision);
    onSaveStateRef.current?.("saved");
    // What was here (unsaved edits included) is what the card's Undo puts back.
    const cause = conflictOrigin.current;
    conflictOrigin.current = null;
    if (cause && !readOnly)
      agentChangesStore.reportRemoteApply({
        id: canvasId,
        kind: "canvas",
        origin: cause.origin,
        before: { document: before },
        after: { document: toCanvasDocument(latest.document) },
        revision: latest.revision,
        at: cause.at,
      });
  }, [canvasId, applyRemote, readOnly]);

  useEffect(() => {
    if (readOnly) return;
    // Canvases created before their first thumbnail get one on open.
    if (thumbnailIsStale(thumbnailUrl.current) && initial.items.length > 0) scheduleThumbnail(2000);
    for (const item of figureItems(initial))
      ownedFigures.current.add(figureApiId(canvasId, item.id));
    // Learn which figures the API already has, then catch up any that changed.
    let live = true;
    void listCanvasFiguresClientApi(canvasId)
      .then((figures) => {
        if (!live) return;
        knownFigures.current = new Map(
          figures.map((f) => [f.id, f.contentHash ?? ""]),
        );
        scheduleFigureSync();
      })
      .catch((err) => console.warn("Couldn't load figures", err));
    return () => {
      live = false;
    };
  }, [readOnly, canvasId, initial, scheduleThumbnail, scheduleFigureSync]);

  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      // Leaving with an edit still pending: save it now rather than drop it.
      // (With a save in flight, that save sends the rest as it finishes.)
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
        if (!saving.current) saveOnLeave();
      }
      if (thumbTimer.current) clearTimeout(thumbTimer.current);
      if (figureTimer.current) clearTimeout(figureTimer.current);
    };
  }, [saveOnLeave]);

  // Drag a figure across into the note next to it (a stack).
  useEffect(() => {
    const root = rootRef.current;
    if (!root || readOnly) return;
    let before: CanvasDocument | null = null;
    const stop = enableFigureDragOut(
      root,
      () => {
        const ids = selectionRef.current;
        const item =
          ids.length === 1
            ? docRef.current.items.find((i) => i.id === ids[0])
            : undefined;
        if (item?.type !== "figure") return null;
        before ??= docRef.current;
        return figureApiId(canvasId, item.id);
      },
      () => {
        // The figure stays where it was on the canvas.
        if (before && docRef.current !== before) undo();
        before = null;
      },
    );
    const reset = () => {
      before = null;
    };
    root.addEventListener("pointerdown", reset, true);
    return () => {
      stop();
      root.removeEventListener("pointerdown", reset, true);
    };
  }, [readOnly, canvasId, undo]);

  useEffect(() => {
    if (readOnly || !userId) return;
    let live = true;
    void listCanvasPeopleClientApi(canvasId)
      .then((list) => live && setPeople(list))
      .catch((err) => console.warn("Couldn't load people to mention", err));
    return () => {
      live = false;
    };
  }, [readOnly, canvasId, userId]);

  // The figure whose code is open beside the canvas ("Code" on a figure).
  const [codeFigureId, setCodeFigureId] = useState<string | null>(null);
  const codeFigure = codeFigureId
    ? doc.items.find((i) => i.id === codeFigureId && i.type === "figure")
    : undefined;
  // A burst of typing is one undo step: its first keystroke records the
  // step, the rest update the figure silently until a pause.
  const typing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editCode = useCallback(
    (source: string) => {
      if (!codeFigureId) return;
      const next = updateItem(docRef.current, codeFigureId, { source });
      change(next, typing.current ? { silent: true } : undefined);
      if (typing.current) clearTimeout(typing.current);
      typing.current = setTimeout(() => (typing.current = null), 1200);
    },
    [change, codeFigureId],
  );

  const onEditorRef = useRef(onEditor);
  onEditorRef.current = onEditor;
  useEffect(() => {
    onEditorRef.current?.({
      rearrange: (direction) => {
        const next = rearrangeDocument(
          docRef.current,
          selectionRef.current,
          direction,
        );
        if (!next) return false;
        change(next);
        // The whole canvas moved: show all of it.
        if (selectionRef.current.length < 2)
          requestAnimationFrame(() => handle.current?.zoomToFit());
        return true;
      },
      undo,
      zoomToFit: () => handle.current?.zoomToFit(),
    });
  }, [change, undo]);

  const onUploadImage = useCallback(
    async (file: File) => {
      try {
        return await uploadNoteImage(file, canvasId);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Image upload failed.");
        throw err;
      }
    },
    [canvasId],
  );

  return (
    // ph-no-capture: the canvas never appears in product-analytics replays.
    <div ref={rootRef} className="ph-no-capture relative h-full w-full">
      <Canvas
        ref={handle}
        doc={doc}
        onChange={onChange}
        exportOverlay={exportWatermark}
        onUndo={readOnly ? undefined : undo}
        onRedo={readOnly ? undefined : redo}
        selection={selection}
        onSelectionChange={setSelection}
        readOnly={readOnly}
        user={user ?? undefined}
        people={people}
        colorScheme={colorScheme}
        themes={CANVAS_THEMES}
        onUploadImage={readOnly ? undefined : onUploadImage}
        onOpenFigure={readOnly ? undefined : setCodeFigureId}
        figureShare={readOnly ? undefined : figureShare}
        style={{ position: "absolute", inset: 0 }}
      />
      {conflict ? (
        <ConflictBar
          what="canvas"
          by={conflict.by}
          onKeepMine={() => void keepMine()}
          onLoadTheirs={() => void loadTheirs()}
        />
      ) : null}
      {codeFigure && codeFigure.type === "figure" ? (
        <FigureCodePane
          source={codeFigure.source}
          onChange={editCode}
          onClose={() => setCodeFigureId(null)}
        />
      ) : null}
    </div>
  );
}
