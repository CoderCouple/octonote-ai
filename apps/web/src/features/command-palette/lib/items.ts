/**
 * Everything the palette can open, from the same workspace lists the side
 * menu uses, each with where it lives ("Research / Q1 / Drafts").
 */
import type { PaletteKind } from "./recent";

export interface PaletteItem {
  kind: PaletteKind;
  id: string;
  title: string;
  /** Project, then folders, joined with " / "; empty when it's in no project. */
  path: string;
}

interface Placed {
  id: string;
  projectId: string | null;
  folderId?: string | null;
}

export interface PaletteSources {
  projects: readonly { id: string; name: string }[];
  folders: readonly { id: string; projectId: string; parentId: string | null; name: string }[];
  notes: readonly (Placed & { title: string })[];
  canvases: readonly (Placed & { title: string })[];
  stacks: readonly (Placed & { name: string })[];
  decks: readonly (Placed & { title: string })[];
}

/** Folders nest at most 10 deep; the guard only stops a broken (cyclic) list. */
const MAX_DEPTH = 12;

export function buildPaletteItems(src: PaletteSources): PaletteItem[] {
  const projectName = new Map(src.projects.map((p) => [p.id, p.name || "Untitled project"]));
  const folderById = new Map(src.folders.map((f) => [f.id, f]));
  const folderPath = new Map<string, string[]>();
  const pathOf = (folderId: string): string[] => {
    const cached = folderPath.get(folderId);
    if (cached) return cached;
    const names: string[] = [];
    let f = folderById.get(folderId);
    for (let i = 0; f && i < MAX_DEPTH; i++) {
      names.unshift(f.name);
      f = f.parentId ? folderById.get(f.parentId) : undefined;
    }
    folderPath.set(folderId, names);
    return names;
  };
  const where = (item: Placed): string => {
    if (!item.projectId) return "";
    const project = projectName.get(item.projectId);
    const folders = item.folderId && folderById.has(item.folderId) ? pathOf(item.folderId) : [];
    return [project ?? "Project", ...folders].join(" / ");
  };
  return [
    ...src.notes.map((n) => ({ kind: "page" as const, id: n.id, title: n.title, path: where(n) })),
    ...src.canvases.map((c) => ({ kind: "canvas" as const, id: c.id, title: c.title, path: where(c) })),
    ...src.stacks.map((s) => ({ kind: "stack" as const, id: s.id, title: s.name, path: where(s) })),
    ...src.decks.map((d) => ({ kind: "deck" as const, id: d.id, title: d.title, path: where(d) })),
    ...src.projects.map((p) => ({ kind: "project" as const, id: p.id, title: p.name, path: "" })),
  ];
}
