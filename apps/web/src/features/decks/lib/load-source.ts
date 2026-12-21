"use client";

import type { CanvasSource, ProjectEntry, NoteBlock, NoteSource, StackSource } from "@octonote/slides";
import { clientApi } from "@/lib/api/client-fetch";

/** What "Make deck" can start from. */
export type DeckSourceRef = { kind: "page" | "stack" | "project"; id: string; title: string };

export type LoadedSource =
  | { kind: "page"; note: NoteSource }
  | { kind: "stack"; stack: StackSource }
  | { kind: "project"; project: { title: string; items: ProjectEntry[] } };

const blocksOf = (document: unknown): NoteBlock[] =>
  document && typeof document === "object" && Array.isArray((document as { blocks?: unknown }).blocks) ? ((document as { blocks: NoteBlock[] }).blocks) : [];

async function loadNote(id: string): Promise<NoteSource> {
  const page = await clientApi.get<{ title: string; document: unknown }>(`/pages/${id}`);
  return { title: page.title, blocks: blocksOf(page.document) };
}

/** A canvas and its slides (frames and figures in the order its own deck uses). */
async function loadCanvas(id: string, title?: string): Promise<CanvasSource> {
  const [canvas, { visibleSlides }, { toCanvasDocument }] = await Promise.all([
    clientApi.get<{ title: string; document: unknown }>(`/canvases/${id}`),
    import("@octonote/octodraw"),
    import("@/features/canvas/lib/document"),
  ]);
  const doc = toCanvasDocument(canvas.document);
  const slides = visibleSlides(doc).map((s) => ({ itemId: s.id, title: s.title }));
  return { title: title ?? canvas.title, canvasId: id, slides, document: canvas.document };
}

async function loadStack(id: string): Promise<StackSource> {
  const stack = await clientApi.get<{ name: string; noteId: string | null; canvasId: string | null }>(`/stacks/${id}`);
  const [note, canvas] = await Promise.all([
    stack.noteId ? loadNote(stack.noteId) : null,
    stack.canvasId ? loadCanvas(stack.canvasId, stack.name) : null,
  ]);
  // An empty canvas adds nothing to the talk.
  const hasCanvas = canvas && ((canvas.document as { items?: unknown[] } | null)?.items?.length ?? 0) > 0;
  return { title: stack.name, note, canvas: hasCanvas ? canvas : null };
}

const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });

/** Everything in the project, in the order the project lists it (by name). */
async function loadProject(id: string): Promise<{ title: string; items: ProjectEntry[] }> {
  const contents = await clientApi.get<{
    project: { name: string };
    notes: { id: string; title: string }[];
    canvases: { id: string; title: string }[];
    stacks: { id: string; name: string }[];
  }>(`/projects/${id}`);
  const refs = [
    ...contents.notes.map((n) => ({ kind: "page" as const, id: n.id, title: n.title })),
    ...contents.canvases.map((c) => ({ kind: "canvas" as const, id: c.id, title: c.title })),
    ...contents.stacks.map((p) => ({ kind: "stack" as const, id: p.id, title: p.name })),
  ].sort(byTitle);
  const items = await Promise.all(
    refs.map(async (ref): Promise<ProjectEntry> => {
      if (ref.kind === "page") return { kind: "page", ...(await loadNote(ref.id)) };
      if (ref.kind === "canvas") return { kind: "canvas", ...(await loadCanvas(ref.id)) };
      return { kind: "stack", ...(await loadStack(ref.id)) };
    }),
  );
  return { title: contents.project.name, items };
}

export async function loadDeckSource(ref: DeckSourceRef): Promise<LoadedSource> {
  if (ref.kind === "page") return { kind: "page", note: await loadNote(ref.id) };
  if (ref.kind === "stack") return { kind: "stack", stack: await loadStack(ref.id) };
  return { kind: "project", project: await loadProject(ref.id) };
}
