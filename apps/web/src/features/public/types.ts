/** Mirrors the API's PublicService response shapes (content plus a byline: author name/avatar, never emails or ids). */
export type PublicKind = "page" | "canvas" | "project" | "notebook" | "deck";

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

export interface PublicProject {
  kind: "project";
  id: string;
  name: string;
  description: string | null;
  defaultView: "notes" | "canvas" | "split" | null;
  note: PublicNote | null;
  canvas: PublicCanvas | null;
  updatedAt: string;
}

export interface PublicNotebook {
  kind: "notebook";
  id: string;
  name: string;
  items: PublicNotebookItem[];
  updatedAt: string;
}

/** A notebook item, with what its grid card / list row shows. */
export interface PublicDeck {
  kind: "deck";
  id: string;
  title: string;
  /** A @octonote/slides deck, without presenter notes. */
  document: unknown;
  updatedAt: string;
}

export interface PublicNotebookItem {
  kind: PublicKind;
  id: string;
  title: string;
  updatedAt: string;
  /** Canvas thumbnail (a project's comes from its canvas); null for notes. */
  thumbnailUrl: string | null;
  /** The opening of the note (a project's own note), plain text. */
  excerpt: string | null;
  /** Reading time; null for canvases. */
  minutes: number | null;
  /** How many slides a presentation has. */
  slideCount?: number;
}

export type PublicResource =
  PublicNote | PublicCanvas | PublicProject | PublicNotebook | PublicDeck;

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
  return r.kind === "project" || r.kind === "notebook" ? r.name : r.title;
}
