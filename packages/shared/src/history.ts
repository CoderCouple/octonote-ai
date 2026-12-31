/**
 * Version history. Notes, canvases and decks keep snapshots of their content
 * as they're saved (at most one per item per 5 minutes, plus one whenever a
 * project version is saved and before a restore). A project version records
 * the revision every item in the project was at, with a message, and can be
 * restored item by item.
 *
 *   GET  /projects/:id/versions                     -> ProjectVersion[] (newest first)
 *   POST /projects/:id/versions { message }         -> ProjectVersion   (editors)
 *   GET  /pages|canvases|decks/:id/revisions        -> ItemRevision[]   (newest first)
 *   GET  /pages|canvases|decks/:id/revisions/:rev   -> ItemRevisionContent (editors, or people invited to it)
 *   POST /pages|canvases|decks/:id/revisions/:rev/restore { baseRevision } -> RevisionRestoreResult (editors)
 *   POST /versions/:id/restore { itemIds? }         -> RestoreResult    (editors)
 */
import { z } from "zod";

/** Kinds that have revisions (a stack's are its note's and its canvas's). */
export const HISTORY_KINDS = ["page", "canvas", "deck"] as const;
export type HistoryKind = (typeof HISTORY_KINDS)[number];

/** Where a save came from. */
export const HISTORY_VIA = ["web", "cli", "mcp", "mobile"] as const;
export type HistoryVia = (typeof HISTORY_VIA)[number];

/** Snapshots kept per item; the oldest go first (never ones a version uses). */
export const ITEM_REVISIONS_MAX = 200;

/** Saves closer together than this share one snapshot (the latest of them). */
export const REVISION_SNAPSHOT_WINDOW_MS = 5 * 60 * 1000;

/**
 * Most snapshots started per item per window: a save by someone else (or an
 * agent) splits off its own snapshot only while fewer than this began in the
 * last window, so people taking turns share one.
 */
export const REVISION_SNAPSHOTS_PER_WINDOW = 2;

/** Versions kept per project; the oldest go first (and their snapshots can then be pruned). */
export const PROJECT_VERSIONS_MAX = 100;

export const VERSION_MESSAGE_MAX = 500;

const Person = z.object({ id: z.string(), name: z.string() });

export const ProjectVersionItemSchema = z.object({
  kind: z.enum(HISTORY_KINDS),
  id: z.string(),
  title: z.string(),
  revision: z.number().int(),
  /** Set for a stack's note and canvas: the stack they belong to. */
  stackId: z.string().nullable().optional(),
});
export type ProjectVersionItem = z.infer<typeof ProjectVersionItemSchema>;

export const ProjectVersionSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  message: z.string(),
  createdAt: z.string(),
  createdBy: Person,
  via: z.enum(HISTORY_VIA),
  agent: z.string().nullable(),
  items: z.array(ProjectVersionItemSchema),
});
export type ProjectVersion = z.infer<typeof ProjectVersionSchema>;

export const ProjectVersionCreateSchema = z.object({
  message: z.string().trim().min(1).max(VERSION_MESSAGE_MAX),
});
export type ProjectVersionCreate = z.infer<typeof ProjectVersionCreateSchema>;

export const ItemRevisionSchema = z.object({
  revision: z.number().int(),
  savedAt: z.string(),
  /** Null when nobody is on record (content from before history was kept). */
  savedBy: Person.nullable(),
  via: z.enum(HISTORY_VIA),
  agent: z.string().nullable(),
});
export type ItemRevision = z.infer<typeof ItemRevisionSchema>;

export const ItemRevisionContentSchema = z.object({
  revision: z.number().int(),
  document: z.unknown(),
  /** Notes only: their markdown at that revision. */
  contentMd: z.string().optional(),
});
export type ItemRevisionContent = z.infer<typeof ItemRevisionContentSchema>;

export const VersionRestoreSchema = z.object({
  /** Only these items of the version; all of them when left out. */
  itemIds: z.array(z.string().min(1).max(64)).max(1000).optional(),
});
export type VersionRestore = z.infer<typeof VersionRestoreSchema>;

export const RestoreResultSchema = z.object({
  /** Items written back, with their new revision. Unchanged, deleted or no-longer-editable items are left out. */
  restored: z.array(z.object({ kind: z.enum(HISTORY_KINDS), id: z.string(), revision: z.number().int() })),
  /**
   * Items that couldn't be written back (changed again while restoring, or
   * their old content no longer saves), with why. The rest were still restored.
   */
  skipped: z.array(z.object({ kind: z.enum(HISTORY_KINDS), id: z.string(), reason: z.string() })),
});
export type RestoreResult = z.infer<typeof RestoreResultSchema>;

/** POST /pages|canvases|decks/:id/revisions/:rev/restore: `baseRevision` is the revision you saw as current. */
export const RevisionRestoreSchema = z.object({
  baseRevision: z.number().int().positive(),
});
export type RevisionRestore = z.infer<typeof RevisionRestoreSchema>;

export const RevisionRestoreResultSchema = z.object({ revision: z.number().int() });
export type RevisionRestoreResult = z.infer<typeof RevisionRestoreResultSchema>;
