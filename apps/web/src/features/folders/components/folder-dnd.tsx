"use client";

/**
 * Drag and drop inside a project (the project page and the side menu):
 * items onto folders or a project's top level, folders into folders, and
 * folders before/after their siblings (the outer quarter of a folder's row
 * or card). Never between projects — that changes who can see an item, so
 * it stays in the Move dialog; such a drop shows a not-allowed cursor.
 *
 * Mouse/touch: drag the row itself; a 6px move starts a drag, so clicks
 * and double-clicks stay clicks. Keyboard: Space on the drag handle (or a
 * side-menu row) picks it up, arrows step between drop targets (and their
 * before/after edges), Space drops, Escape cancels.
 *
 * What a drop means is planned in lib/dnd.ts; the caller does the move.
 */
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { snapCenterToCursor } from "@dnd-kit/modifiers";
import type { FolderLike, FolderTreeNode } from "@octonote/shared";
import { Ban, type LucideIcon } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { planDrop, zoneAt, type DragSubject, type DropPlan, type DropTarget, type DropZone, type Point } from "../lib/dnd";

export interface DragData {
  subject: DragSubject;
  /** What the overlay and screen readers call it. */
  label: string;
  icon: LucideIcon;
  /** Anything the caller needs to do the move (e.g. the row). */
  payload?: unknown;
}

export interface DropData {
  target: DropTarget;
  /** What screen readers call it. */
  label: string;
  /** A folder that can also be dropped before/after (reordering), along this axis. */
  edges?: "x" | "y";
}

interface OverState {
  id: string;
  zone: DropZone;
  plan: DropPlan;
}

interface DndState {
  active: DragData | null;
  over: OverState | null;
}

const State = createContext<DndState>({ active: null, over: null });

/** When the last keyboard drag picked up or dropped: the Space keyup that follows mustn't also click. */
let keyboardDragAt = 0;
/** For buttons that are also drag sources: true for the Space keyup that ends a keyboard pick-up or drop. */
export function isDragKeyUp(e: React.KeyboardEvent) {
  return e.code === "Space" && Date.now() - keyboardDragAt < 800;
}

function center(r: { left: number; top: number; width: number; height: number }): Point {
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

export function FolderDnd<F extends FolderLike>({
  treeFor,
  onDrop,
  children,
}: {
  /** The folder tree of a project (the dragged thing's project). */
  treeFor: (projectId: string) => readonly FolderTreeNode<F>[];
  /** Do the move. Errors are shown as a toast. */
  onDrop: (drag: DragData, plan: Exclude<DropPlan, { kind: "none" | "refused" }>, drop: DropData) => Promise<void> | void;
  children: ReactNode;
}) {
  const [active, setActive] = useState<DragData | null>(null);
  const [over, setOver] = useState<OverState | null>(null);
  const point = useRef<Point | null>(null);
  // Keyboard: which drop stop we're on (a target, maybe one of its edges).
  const stop = useRef(-1);

  const plan = useCallback(
    (drag: DragData, drop: DropData, zone: DropZone): DropPlan =>
      planDrop(drag.subject.projectId ? treeFor(drag.subject.projectId) : [], drag.subject, drop.target, zone),
    [treeFor],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
      coordinateGetter: useCallback<KeyboardCoordinateGetter>((event, { context }) => {
        const { droppableContainers, droppableRects, collisionRect, active: a } = context;
        if (!collisionRect) return undefined;
        const edgesOf = (id: string) => (droppableContainers.get(id)?.data.current as DropData | undefined)?.edges;
        const isFolderDrag = (a?.data.current as DragData | undefined)?.subject.type === "folder";
        // Every place to stop, in reading order: a target's middle, plus its edges when it reorders.
        const stops: Point[] = [];
        const rects = [...droppableRects.entries()]
          .filter(([id]) => !droppableContainers.get(id)?.disabled)
          .map(([id, r]) => ({ id: String(id), r }))
          .sort((p, q) => p.r.top - q.r.top || p.r.left - q.r.left);
        for (const { id, r } of rects) {
          const c = center(r);
          const axis = isFolderDrag ? edgesOf(id) : undefined;
          if (axis === "y") stops.push({ x: c.x, y: r.top + r.height * 0.12 }, c, { x: c.x, y: r.top + r.height * 0.88 });
          else if (axis === "x") stops.push({ x: r.left + r.width * 0.12, y: c.y }, c, { x: r.left + r.width * 0.88, y: c.y });
          else stops.push(c);
        }
        if (!stops.length) return undefined;
        const forward = event.code === "ArrowDown" || event.code === "ArrowRight";
        const back = event.code === "ArrowUp" || event.code === "ArrowLeft";
        if (!forward && !back) return undefined;
        event.preventDefault();
        if (stop.current < 0 || stop.current >= stops.length) {
          // First step: from the stop nearest to where the dragged thing is.
          const c = center(collisionRect);
          stop.current = stops.reduce(
            (best, s, i) => (Math.hypot(s.x - c.x, s.y - c.y) < Math.hypot(stops[best]!.x - c.x, stops[best]!.y - c.y) ? i : best),
            0,
          );
        }
        stop.current = Math.max(0, Math.min(stops.length - 1, stop.current + (forward ? 1 : -1)));
        const p = stops[stop.current]!;
        return { x: p.x - collisionRect.width / 2, y: p.y - collisionRect.height / 2 };
      }, []),
    }),
  );

  // The innermost target under the pointer (or, by keyboard, under the overlay's centre).
  const collisionDetection = useCallback<CollisionDetection>(({ droppableContainers, droppableRects, pointerCoordinates, collisionRect }) => {
    const p = pointerCoordinates ?? center(collisionRect);
    point.current = p;
    let best: { id: string | number; area: number } | null = null;
    for (const c of droppableContainers) {
      if (c.disabled) continue;
      const r = droppableRects.get(c.id);
      if (!r) continue;
      if (p.x < r.left || p.x > r.left + r.width || p.y < r.top || p.y > r.top + r.height) continue;
      const area = r.width * r.height;
      if (!best || area < best.area) best = { id: c.id, area };
    }
    return best ? [{ id: best.id, data: { droppableContainer: droppableContainers.find((c) => c.id === best!.id) } }] : [];
  }, []);

  const track = useCallback(
    (e: DragMoveEvent) => {
      const drag = e.active.data.current as DragData | undefined;
      const drop = e.over?.data.current as DropData | undefined;
      if (!drag || !drop || !e.over || !point.current) {
        setOver((prev) => (prev ? null : prev));
        return;
      }
      const zone = drag.subject.type === "folder" && drop.edges ? zoneAt(e.over.rect, point.current, drop.edges, true) : "into";
      const next: OverState = { id: String(e.over.id), zone, plan: plan(drag, drop, zone) };
      setOver((prev) => (prev && prev.id === next.id && prev.zone === next.zone && prev.plan.kind === next.plan.kind ? prev : next));
    },
    [plan],
  );

  // A drag that ends over a link must not also follow it.
  const swallowClick = useRef<((e: MouseEvent) => void) | null>(null);
  function stopSwallowing() {
    const fn = swallowClick.current;
    if (!fn) return;
    setTimeout(() => window.removeEventListener("click", fn, true), 0);
    swallowClick.current = null;
  }

  function start(e: DragStartEvent) {
    setActive((e.active.data.current as DragData | undefined) ?? null);
    stop.current = -1;
    if (e.activatorEvent instanceof KeyboardEvent) keyboardDragAt = Date.now();
    else {
      const fn = (ev: MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      stopSwallowing();
      swallowClick.current = fn;
      window.addEventListener("click", fn, true);
      // dnd-kit skips onDragEnd for a drag released before it finished starting
      // (a very quick flick), so clean up on the release itself as well.
      const release = () => {
        window.removeEventListener("pointerup", release, true);
        window.removeEventListener("pointercancel", release, true);
        setTimeout(() => {
          if (swallowClick.current === fn) stopSwallowing();
          setActive(null);
          setOver(null);
        }, 0);
      };
      window.addEventListener("pointerup", release, true);
      window.addEventListener("pointercancel", release, true);
    }
  }

  function end(e: DragEndEvent) {
    const drag = e.active.data.current as DragData | undefined;
    const drop = e.over?.data.current as DropData | undefined;
    const zone = over && e.over && over.id === String(e.over.id) ? over.zone : "into";
    setActive(null);
    setOver(null);
    stopSwallowing();
    if (e.activatorEvent instanceof KeyboardEvent) keyboardDragAt = Date.now();
    if (!drag || !drop) return;
    const p = plan(drag, drop, zone);
    if (p.kind === "none") return;
    if (p.kind === "refused") {
      toast(p.reason);
      return;
    }
    void Promise.resolve(onDrop(drag, p, drop)).catch((err: unknown) =>
      toast.error(err instanceof Error ? err.message : "Couldn't move it."),
    );
  }

  function cancel() {
    setActive(null);
    setOver(null);
    stopSwallowing();
    keyboardDragAt = Date.now();
  }

  const announcements = useMemo<Announcements>(() => {
    const name = (a: { data: { current?: unknown } } | null) => (a?.data.current as DragData | DropData | undefined)?.label ?? "it";
    return {
      onDragStart: ({ active: a }) => `Picked up ${name(a)}.`,
      onDragOver: ({ active: a, over: o }) => (o ? `${name(a)} is over ${name(o)}.` : `${name(a)} is not over a folder.`),
      onDragEnd: ({ active: a, over: o }) => (o ? `Dropped ${name(a)} on ${name(o)}.` : `${name(a)} was dropped back.`),
      onDragCancel: ({ active: a }) => `Moving ${name(a)} was cancelled.`,
    };
  }, []);

  const refused = over?.plan.kind === "refused";
  const Icon = active?.icon;
  return (
    <State.Provider value={{ active, over }}>
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        onDragStart={start}
        onDragMove={track}
        onDragOver={track}
        onDragEnd={end}
        onDragCancel={cancel}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              "To move it, press Space, use the arrow keys to go to a folder, then press Space again to drop it there. Press Escape to cancel.",
          },
        }}
      >
        {children}
        <DragOverlay modifiers={[snapCenterToCursor]} dropAnimation={null}>
          {active && Icon ? (
            <div
              className={cn(
                "bg-popover text-foreground-strong flex max-w-64 items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium shadow-lg",
                refused && "text-muted-foreground",
              )}
            >
              {refused ? <Ban className="size-4 shrink-0" /> : <Icon className="size-4 shrink-0" />}
              <span className="truncate">{active.label}</span>
            </div>
          ) : null}
        </DragOverlay>
        {active ? (
          // While dragging, the whole page shows what a drop would do.
          <style>{`*, *::before, *::after { cursor: ${refused ? "not-allowed" : "grabbing"} !important; }`}</style>
        ) : null}
      </DndContext>
    </State.Provider>
  );
}

/** Whether a drag is in progress (e.g. to quiet hover effects). */
export function useDragActive() {
  return useContext(State).active;
}

/**
 * A row or card that can be dragged. Spread `pointer` on the element itself
 * and `handle` on its focusable link or button (Space picks it up).
 */
export function useFolderDraggable(id: string, data: DragData, disabled = false) {
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id, data, disabled });
  return {
    setNodeRef,
    isDragging,
    pointer: (disabled ? {} : { onPointerDown: listeners?.onPointerDown }) as {
      onPointerDown?: React.PointerEventHandler;
    },
    // Only the instructions: the element keeps its own role (a link stays a link).
    handle: (disabled
      ? {}
      : { "aria-describedby": attributes["aria-describedby"], onKeyDown: listeners?.onKeyDown }) as {
      "aria-describedby"?: string;
      onKeyDown?: React.KeyboardEventHandler;
    },
  };
}

/** A folder (or a project's top level) things can be dropped on. */
export function useFolderDroppable(id: string, data: DropData, disabled = false) {
  const { setNodeRef } = useDroppable({ id, data, disabled });
  const { active, over } = useContext(State);
  const here = active && over?.id === id ? over : null;
  return {
    setNodeRef,
    /** What dropping here now would do; null when nothing is dragged over it. */
    zone: here && here.plan.kind !== "none" && here.plan.kind !== "refused" ? here.zone : null,
    refused: here?.plan.kind === "refused",
  };
}

// Written out in full so Tailwind sees every class.
const BARS = {
  y: {
    before: "shadow-[inset_0_2px_0_0_var(--foreground-strong)]",
    after: "shadow-[inset_0_-2px_0_0_var(--foreground-strong)]",
  },
  x: {
    before: "shadow-[inset_2px_0_0_0_var(--foreground-strong)]",
    after: "shadow-[inset_-2px_0_0_0_var(--foreground-strong)]",
  },
};
const CELL_BARS = {
  before: "[&>td]:shadow-[inset_0_2px_0_0_var(--foreground-strong)]",
  after: "[&>td]:shadow-[inset_0_-2px_0_0_var(--foreground-strong)]",
};

/**
 * Classes for a drop target's highlight: filled when dropping into it, a bar
 * on the side it would go when reordering. `cells`: a table row (the cells
 * carry it).
 */
export function dropClasses(zone: DropZone | null, axis: "x" | "y" = "y", cells = false) {
  if (!zone) return "";
  if (zone === "into") return cells ? "bg-accent [&>td]:bg-accent" : "bg-accent ring-foreground-strong/40 ring-2";
  return cells ? CELL_BARS[zone] : BARS[axis][zone];
}
