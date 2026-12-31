/**
 * History (project versions + item revisions), defined locally from the API
 * contract: GET/POST /projects/:id/versions, GET /<kind>/:id/revisions[/:rev],
 * POST /versions/:id/restore.
 */

/** Where a save came from. */
export type Via = "web" | "cli" | "mcp" | "mobile";

/** Kinds that keep their own revisions (a stack's history is its note's and canvas's). */
export type RevisedKind = "page" | "canvas" | "deck";

/**
 * Kinds that appear in a version. The server never sends "stack": a stack's
 * note and canvas come back as a page and a canvas carrying `stackId`.
 */
export type VersionItemKind = RevisedKind;

/** What a tab can show: a stack is opened as one item even though its history is its pair's. */
export type OpenItemKind = RevisedKind | "stack";

/** The item the drawer is opened on (the active tab), or null for the project alone. */
export interface HistoryItemRef {
  kind: OpenItemKind;
  id: string;
  title: string;
}

export interface VersionItem {
  kind: VersionItemKind;
  id: string;
  title: string;
  revision: number;
  /** Set for a stack's note and canvas: the stack they belong to. */
  stackId?: string | null;
}

/** A named snapshot of every item in a project. Ids are "ver_…". */
export interface Version {
  id: string;
  projectId: string;
  message: string;
  createdAt: string;
  createdBy: { id: string; name: string };
  via: Via;
  agent: string | null;
  items: VersionItem[];
}

/** One saved revision of a note, canvas or deck. */
export interface Revision {
  revision: number;
  savedAt: string;
  savedBy: { id: string; name: string } | null;
  via: Via;
  agent: string | null;
}

/** An item's content at one revision. */
export interface RevisionContent {
  revision: number;
  document: unknown;
  contentMd?: string;
}

export interface RestoreResult {
  restored: { kind: RevisedKind; id: string; revision: number }[];
  /** Items that couldn't be written back (changed again meanwhile, no longer editable…), with why. Older APIs leave it out. */
  skipped?: { kind: RevisedKind; id: string; reason: string }[];
}
