/** Mirrors the API's PublicService response shapes (content plus a byline: author name/avatar, never emails or ids). */
export type PublicKind = "page" | "canvas" | "stack" | "project" | "deck";

/**
 * The kind named in a /pub/<slug>/<kind>/<id> address. Links made before the
 * 2026-12-20 rename say "project" for a stack and "notebook" for a project,
 * so the id's prefix decides: stk_/prj_ is a stack, ntb_ a project.
 */
export function publicKindFromUrl(kind: string, id: string): PublicKind | null {
  if (id.startsWith("stk_") || id.startsWith("prj_")) return kind === "stack" || kind === "project" || kind === "split" ? "stack" : null;
  if (id.startsWith("ntb_")) return kind === "project" || kind === "notebook" ? "project" : null;
  if (kind === "page" || kind === "canvas" || kind === "deck") return kind;
  if (kind === "presentation") return "deck";
  return null;
}

export interface PublicNote {
  kind: "page";
  id: string;
  title: string;
  document: unknown;
  contentMd: string;
  updatedAt: string;
}

export interface PublicCanvas {
  kind: "canvas";
  id: string;
  title: string;
  document: unknown;
  thumbnailUrl: string | null;
  updatedAt: string;
}

export interface PublicStack {
  kind: "stack";
  id: string;
  name: string;
  description: string | null;
  defaultView: "notes" | "canvas" | "split" | null;
  note: PublicNote | null;
  canvas: PublicCanvas | null;
  updatedAt: string;
}

export interface PublicProject {
  kind: "project";
  id: string;
  name: string;
  items: PublicProjectItem[];
  /**
   * Its folders, flat. Names and order only: a folder has no page, link or
   * access of its own; `?folder=` on the project page is view state.
   * Optional for API versions from before folders.
   */
  folders?: PublicFolder[];
  updatedAt: string;
}

/** A folder inside a published project (see PublicProject.folders). */
export interface PublicFolder {
  id: string;
  parentId: string | null;
  name: string;
  position: number;
}

/** A project item, with what its grid card / list row shows. */
export interface PublicDeck {
  kind: "deck";
  id: string;
  title: string;
  /** A @octonote/slides deck, without presenter notes. */
  document: unknown;
  updatedAt: string;
}

export interface PublicProjectItem {
  kind: PublicKind;
  id: string;
  title: string;
  updatedAt: string;
  /** Canvas thumbnail (a stack's comes from its canvas); null for notes. */
  thumbnailUrl: string | null;
  /** The opening of the note (a stack's own note), plain text. */
  excerpt: string | null;
  /** Reading time; null for canvases. */
  minutes: number | null;
  /** How many slides a presentation has. */
  slideCount?: number;
  /** The project folder it sits in; null (or missing) at the top level. */
  folderId?: string | null;
}

export type PublicResource =
  PublicNote | PublicCanvas | PublicStack | PublicProject | PublicDeck;

export interface PublicByline {
  /** Display name and avatar only — never an email or id. */
  /** `name` is null until the author sets one (email-derived names are never shown). */
  author: { name: string | null; avatarUrl: string | null } | null;
  /** When the published root went public. */
  publishedAt: string | null;
}

export interface PublicView {
  root: { kind: PublicKind; id: string; title: string; slug: string };
  resource: PublicResource;
  byline: PublicByline;
  /** Whether the page, embeds and downloads carry the "Octonote AI" badge. */
  badge: boolean;
}

export function publicTitle(r: PublicResource): string {
  return r.kind === "stack" || r.kind === "project" ? r.name : r.title;
}
