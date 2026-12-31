import { z } from "zod";

export * from "./ids";
export * from "./folders";
import { ID_PREFIXES, type IdPrefix } from "./ids";
import { FolderIdSchema } from "./folders";
import { CRM_LOG_KINDS, CRM_STATUSES, PARTNER_KINDS } from "./admin";

// =============================================================================
// ID validators
// =============================================================================

const UUID_BODY = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/.source;

function prefixedId<P extends IdPrefix>(prefix: P) {
  return z.string().regex(new RegExp(`^${prefix}_${UUID_BODY}$`), {
    message: `Expected ${prefix}_<uuid> id`,
  });
}

export const UserIdSchema = prefixedId(ID_PREFIXES.user);
export const WorkspaceIdSchema = prefixedId(ID_PREFIXES.workspace);
export const WorkspaceMemberIdSchema = prefixedId(ID_PREFIXES.workspaceMember);
export const ProjectIdSchema = prefixedId(ID_PREFIXES.project);
/** New stacks are `stk_`; stacks made before the rename keep `prj_`. */
export const StackIdSchema = z.string().regex(new RegExp(`^(${ID_PREFIXES.stack}|${ID_PREFIXES.stackLegacy})_${UUID_BODY}$`), {
  message: `Expected ${ID_PREFIXES.stack}_<uuid> id`,
});
export const ResourceShareIdSchema = prefixedId(ID_PREFIXES.resourceShare);
export const PageIdSchema = prefixedId(ID_PREFIXES.page);
export const DeckIdSchema = prefixedId(ID_PREFIXES.deck);
export const CanvasIdSchema = prefixedId(ID_PREFIXES.canvas);
export const CanvasSnapshotIdSchema = prefixedId(ID_PREFIXES.canvasSnapshot);
export const ChangeEventIdSchema = prefixedId(ID_PREFIXES.changeEvent);

export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  service: z.string(),
  timestamp: z.string(),
});

// =============================================================================
// Workspaces
// =============================================================================

export const WorkspaceRoleSchema = z.enum(["OWNER", "ADMIN", "MEMBER"]);

const SlugSchema = z
  .string()
  .min(2)
  .max(40)
  .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/, "lowercase letters, digits, hyphens");

export const WorkspaceCreateSchema = z.object({
  name: z.string().min(1).max(120),
  slug: SlugSchema.optional(),
});

export const WorkspaceUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  slug: SlugSchema.optional(),
});

export const WorkspaceSchema = z.object({
  id: WorkspaceIdSchema,
  name: z.string(),
  slug: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const WorkspaceMemberSchema = z.object({
  id: WorkspaceMemberIdSchema,
  workspaceId: WorkspaceIdSchema,
  userId: UserIdSchema,
  role: WorkspaceRoleSchema,
  createdAt: z.string(),
  user: z
    .object({
      id: UserIdSchema,
      name: z.string(),
      email: z.string(),
      avatarUrl: z.string().nullable(),
    })
    .optional(),
});

// =============================================================================
// Per-resource settings (UI prefs in DB)
// =============================================================================

export const StackViewSchema = z.enum(["notes", "canvas", "split"]);

export const StackSettingsSchema = z
  .object({
    defaultView: StackViewSchema.optional(),
  })
  .passthrough();

export const PageSettingsSchema = z
  .object({
    font: z.enum(["sans", "serif", "mono"]).optional(),
    lineWidth: z.enum(["narrow", "default", "wide"]).optional(),
  })
  .passthrough();

export const CanvasSettingsSchema = z
  .object({
    showGrid: z.boolean().optional(),
    snapToGrid: z.boolean().optional(),
  })
  .passthrough();

// =============================================================================
// Sharing + publishing (Google Docs model)
// =============================================================================

export const ResourceKindSchema = z.enum(["page", "canvas", "stack", "project", "deck"]);
/** Grantable to a person or via "anyone with the link". */
export const ShareRoleSchema = z.enum(["viewer", "editor"]);
/** Effective role of the caller; owner = workspace OWNER/ADMIN or creator in the chain. */
export const AccessRoleSchema = z.enum(["viewer", "editor", "owner"]);
export const LinkAccessSchema = z.enum(["restricted", "anyone_with_link"]);
export const ShareStatusSchema = z.enum(["active", "pending", "revoked"]);

/** Embedded in every shareable resource DTO. */
const SharingFields = {
  linkAccess: LinkAccessSchema,
  linkRole: ShareRoleSchema,
  publicSlug: z.string().nullable(),
  publishedAt: z.string().nullable(),
  /** Caller's effective role; set on single-resource fetches. */
  myRole: AccessRoleSchema.optional(),
};

export const GeneralAccessUpdateSchema = z.object({
  linkAccess: LinkAccessSchema,
  linkRole: ShareRoleSchema.default("viewer"),
});

export const PublishUpdateSchema = z.object({
  published: z.boolean(),
});

export const PublishStateSchema = z.object({
  resourceKind: ResourceKindSchema,
  resourceId: z.string(),
  published: z.boolean(),
  publicSlug: z.string().nullable(),
  publicUrl: z.string().nullable(),
  /** Set when this resource is public only because an ancestor is published. */
  publishedVia: z
    .object({ kind: ResourceKindSchema, id: z.string(), name: z.string() })
    .nullable(),
});

export const ShareCreateSchema = z.object({
  resourceKind: ResourceKindSchema,
  resourceId: z.string(),
  email: z.string().email().transform((e) => e.toLowerCase()),
  role: ShareRoleSchema.default("viewer"),
});

export const ShareUpdateSchema = z.object({
  role: ShareRoleSchema,
});

export const ShareSchema = z.object({
  id: ResourceShareIdSchema,
  resourceKind: ResourceKindSchema,
  resourceId: z.string(),
  role: ShareRoleSchema,
  status: ShareStatusSchema,
  /** Present once the grantee has an account. */
  user: z
    .object({ id: UserIdSchema, name: z.string(), email: z.string(), avatarUrl: z.string().nullable() })
    .nullable(),
  /** Present while the invite is pending (no account yet). */
  pendingEmail: z.string().nullable(),
  createdAt: z.string(),
});

/**
 * Moves a standalone note/canvas, a stack or a deck in or out of a project,
 * or between the folders of one project. `folderId` must be a folder of
 * `projectId` (null = the project's top level). Left out, a move to another
 * project (or out of one) lands at the top level and a move within the same
 * project keeps the item's folder.
 */
export const MoveToProjectSchema = z.object({
  projectId: ProjectIdSchema.nullable(),
  folderId: FolderIdSchema.nullable().optional(),
});

// =============================================================================
// Projects — folder-like; an item is in at most one project
// =============================================================================

export const ProjectCreateSchema = z.object({
  name: z.string().min(1).max(120),
  icon: z.string().max(50).optional(),
});

export const ProjectUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  icon: z.string().max(50).nullable().optional(),
});

export const ProjectSchema = z.object({
  id: ProjectIdSchema,
  workspaceId: WorkspaceIdSchema,
  createdByUserId: UserIdSchema,
  name: z.string(),
  icon: z.string().nullable(),
  ...SharingFields,
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Live per-person grants; list endpoints only. */
  sharedCount: z.number().optional(),
  /** Live items inside, by kind (list endpoint only). */
  counts: z.object({ notes: z.number(), canvases: z.number(), stacks: z.number(), decks: z.number().optional(), studio: z.number().optional(), folders: z.number().optional() }).optional(),
});

// =============================================================================
// Stacks — eraser-style files: exactly one note + one canvas, owned by the stack
// =============================================================================

export const StackCreateSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  icon: z.string().max(50).optional(),
  projectId: ProjectIdSchema.optional(),
  /** A folder of the project; on its own it also picks the project. */
  folderId: FolderIdSchema.optional(),
});

export const StackUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).nullable().optional(),
  icon: z.string().max(50).nullable().optional(),
  settings: StackSettingsSchema.optional(),
});

export const StackSchema = z.object({
  id: StackIdSchema,
  workspaceId: WorkspaceIdSchema,
  projectId: ProjectIdSchema.nullable(),
  /** The folder of its project it sits in; null at the project's top level or outside projects. */
  folderId: FolderIdSchema.nullable(),
  createdByUserId: UserIdSchema,
  name: z.string(),
  description: z.string().nullable(),
  icon: z.string().nullable(),
  settings: StackSettingsSchema,
  ...SharingFields,
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
  /** Set by list endpoints only; undefined on single-resource fetches. */
  hasNote: z.boolean().optional(),
  hasCanvas: z.boolean().optional(),
  /** The stack canvas's thumbnail (list endpoints only). */
  thumbnailUrl: z.string().nullable().optional(),
  /** Set by list endpoints only. */
  creator: z.object({ id: z.string(), name: z.string(), email: z.string() }).nullable().optional(),
  /** Live per-person grants; list endpoints only. */
  sharedCount: z.number().optional(),
});

// =============================================================================
// Notes (pages)
// =============================================================================

/** Standalone note. A stack's note is created with its stack. */
/** Markdown accepted by the API (CLI / agents); about 2 MB of text. */
export const NoteMarkdownSchema = z.string().max(2_000_000);

export const PageCreateSchema = z.object({
  title: z.string().min(1).max(120).default("Untitled"),
  projectId: ProjectIdSchema.optional(),
  /** A folder of the project; on its own it also picks the project. */
  folderId: FolderIdSchema.optional(),
  /** Optional starting content, converted to note blocks by the API. */
  markdown: NoteMarkdownSchema.optional(),
});

/** PUT /pages/:id/markdown (replace) and POST /pages/:id/markdown/append. */
export const PageMarkdownSchema = z.object({
  markdown: NoteMarkdownSchema,
  title: z.string().min(1).max(120).optional(),
  /**
   * The item's `revision` this edit was made on. When set, the save is refused
   * with 409 STALE_REVISION if the content changed since (another tab, the CLI
   * or an agent). Left out, the save always wins (older clients).
   */
  baseRevision: z.number().int().positive().optional(),
});
export type PageMarkdown = z.infer<typeof PageMarkdownSchema>;

export const PageUpdateSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  document: z.unknown().optional(),
  contentMd: z.string().optional(),
  settings: PageSettingsSchema.optional(),
  /**
   * The item's `revision` this edit was made on. When set, the save is refused
   * with 409 STALE_REVISION if the content changed since (another tab, the CLI
   * or an agent). Left out, the save always wins (older clients).
   */
  baseRevision: z.number().int().positive().optional(),
});

export const PageSchema = z.object({
  id: PageIdSchema,
  workspaceId: WorkspaceIdSchema,
  stackId: StackIdSchema.nullable(),
  projectId: ProjectIdSchema.nullable(),
  /** The folder of its project it sits in; null at the project's top level or outside projects. */
  folderId: FolderIdSchema.nullable(),
  title: z.string(),
  document: z.unknown(),
  contentMd: z.string(),
  settings: PageSettingsSchema,
  /** Goes up by one on every content change (document / markdown), never on title or settings. */
  revision: z.number().int(),
  ...SharingFields,
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

// =============================================================================
// Canvases
// =============================================================================

/** Standalone canvas. A stack's canvas is created with its stack. */
/** A mermaid flowchart the API lays out as a canvas (CLI / agents). */
export const CanvasMermaidSourceSchema = z.string().min(1).max(200_000);

/** octodraw diagram code (icons, groups, colours), drawn as one figure on the canvas. */
export const CanvasDiagramSourceSchema = z.string().min(1).max(20_000);

export const CanvasCreateSchema = z.object({
  title: z.string().min(1).max(120).default("Untitled canvas"),
  projectId: ProjectIdSchema.optional(),
  /** A folder of the project; on its own it also picks the project. */
  folderId: FolderIdSchema.optional(),
  /** Optional starting diagram in octodraw diagram code (preferred). */
  diagram: CanvasDiagramSourceSchema.optional(),
  /** Optional starting diagram: a mermaid flowchart, drawn as real shapes (fallback). */
  mermaid: CanvasMermaidSourceSchema.optional(),
});

/** PUT /canvases/:id/diagram — redraw the canvas from octodraw diagram code. */
export const CanvasDiagramSchema = z.object({
  diagram: CanvasDiagramSourceSchema,
  title: z.string().min(1).max(120).optional(),
});
export type CanvasDiagram = z.infer<typeof CanvasDiagramSchema>;

/** PUT /canvases/:id/mermaid — redraw the canvas from a flowchart. */
export const CanvasMermaidSchema = z.object({
  mermaid: CanvasMermaidSourceSchema,
  title: z.string().min(1).max(120).optional(),
});
export type CanvasMermaid = z.infer<typeof CanvasMermaidSchema>;

export const CanvasUpdateSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  document: z.unknown().optional(),
  /** Supabase Storage URL of a PNG the client uploaded; validated server-side. */
  thumbnailUrl: z.string().url().max(2000).nullable().optional(),
  settings: CanvasSettingsSchema.optional(),
  /**
   * The item's `revision` this edit was made on. When set, the save is refused
   * with 409 STALE_REVISION if the content changed since (another tab, the CLI
   * or an agent). Left out, the save always wins (older clients).
   */
  baseRevision: z.number().int().positive().optional(),
});

export const CanvasSchema = z.object({
  id: CanvasIdSchema,
  workspaceId: WorkspaceIdSchema,
  stackId: StackIdSchema.nullable(),
  projectId: ProjectIdSchema.nullable(),
  /** The folder of its project it sits in; null at the project's top level or outside projects. */
  folderId: FolderIdSchema.nullable(),
  title: z.string(),
  document: z.unknown(),
  /** PNG snapshot used by the notes `canvasReference` block; null until first save. */
  thumbnailUrl: z.string().nullable(),
  settings: CanvasSettingsSchema,
  /** Goes up by one on every document change, never on title, thumbnail or settings. */
  revision: z.number().int(),
  ...SharingFields,
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

/** Props of the `canvasReference` BlockNote block. Reference only — never renders tldraw inline. */
export const CanvasReferenceBlockPropsSchema = z.object({
  canvasId: CanvasIdSchema,
});

// =============================================================================
// Audit
// =============================================================================

export const ChangeEventSchema = z.object({
  id: ChangeEventIdSchema,
  workspaceId: WorkspaceIdSchema,
  userId: UserIdSchema.nullable(),
  entityType: z.string(),
  entityId: z.string(),
  action: z.string(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  patch: z.unknown().nullable(),
  createdAt: z.string(),
});

// =============================================================================
// User preferences
// =============================================================================

export const NotesFontFamilySchema = z.enum([
  "source-serif",
  "fraunces",
  "instrument-serif",
  "georgia",
  "newsreader",
  "inter",
  "geist",
  "system",
  "ia-writer-mono",
]);
export const NotesFontSizeSchema = z.enum(["sm", "md", "lg", "xl"]);
export const NotesLineHeightSchema = z.enum(["compact", "normal", "relaxed"]);
export const ThemeSchema = z.enum(["system", "light", "dark"]);

export const UserPreferenceSchema = z.object({
  userId: UserIdSchema,
  notesFontFamily: NotesFontFamilySchema,
  notesFontSize: NotesFontSizeSchema,
  notesLineHeight: NotesLineHeightSchema,
  theme: ThemeSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const UserPreferenceUpdateSchema = z.object({
  notesFontFamily: NotesFontFamilySchema.optional(),
  notesFontSize: NotesFontSizeSchema.optional(),
  notesLineHeight: NotesLineHeightSchema.optional(),
  theme: ThemeSchema.optional(),
  emailOnShare: z.boolean().optional(),
  analytics: z.boolean().optional(),
});

// =============================================================================
// Types
// =============================================================================

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;
export type WorkspaceCreate = z.infer<typeof WorkspaceCreateSchema>;
export type WorkspaceUpdate = z.infer<typeof WorkspaceUpdateSchema>;
export type Workspace = z.infer<typeof WorkspaceSchema>;
export type WorkspaceMember = z.infer<typeof WorkspaceMemberSchema>;

export type ResourceKind = z.infer<typeof ResourceKindSchema>;
export type ShareRole = z.infer<typeof ShareRoleSchema>;
export type AccessRole = z.infer<typeof AccessRoleSchema>;
export type LinkAccess = z.infer<typeof LinkAccessSchema>;
export type ShareStatus = z.infer<typeof ShareStatusSchema>;
export type GeneralAccessUpdate = z.infer<typeof GeneralAccessUpdateSchema>;
export type PublishUpdate = z.infer<typeof PublishUpdateSchema>;
export type PublishState = z.infer<typeof PublishStateSchema>;
export type ShareCreate = z.infer<typeof ShareCreateSchema>;
export type ShareUpdate = z.infer<typeof ShareUpdateSchema>;
export type Share = z.infer<typeof ShareSchema>;
export type MoveToProject = z.infer<typeof MoveToProjectSchema>;

export type Project = z.infer<typeof ProjectSchema>;
export type ProjectCreate = z.infer<typeof ProjectCreateSchema>;
export type ProjectUpdate = z.infer<typeof ProjectUpdateSchema>;

export type StackView = z.infer<typeof StackViewSchema>;
export type StackSettings = z.infer<typeof StackSettingsSchema>;
export type PageSettings = z.infer<typeof PageSettingsSchema>;
export type CanvasSettings = z.infer<typeof CanvasSettingsSchema>;

export type Stack = z.infer<typeof StackSchema>;
export type StackCreate = z.infer<typeof StackCreateSchema>;
export type StackUpdate = z.infer<typeof StackUpdateSchema>;

export type Page = z.infer<typeof PageSchema>;
export type PageCreate = z.infer<typeof PageCreateSchema>;
export type PageUpdate = z.infer<typeof PageUpdateSchema>;

export type Canvas = z.infer<typeof CanvasSchema>;
export type CanvasCreate = z.infer<typeof CanvasCreateSchema>;
export type CanvasUpdate = z.infer<typeof CanvasUpdateSchema>;
export type CanvasReferenceBlockProps = z.infer<typeof CanvasReferenceBlockPropsSchema>;

export type ChangeEvent = z.infer<typeof ChangeEventSchema>;

export type NotesFontFamily = z.infer<typeof NotesFontFamilySchema>;
export type NotesFontSize = z.infer<typeof NotesFontSizeSchema>;
export type NotesLineHeight = z.infer<typeof NotesLineHeightSchema>;
export type Theme = z.infer<typeof ThemeSchema>;
export type UserPreference = z.infer<typeof UserPreferenceSchema>;
export type UserPreferenceUpdate = z.infer<typeof UserPreferenceUpdateSchema>;
export * from "./text-preview";
export * from "./library";
export * from "./support";
export * from "./feedback";
export * from "./studio";
export * from "./decks";
export * from "./live";
export * from "./history";
export * from "./support-access";
export * from "./billing";

// =============================================================================
// Promo codes (admin) and billing actions
// =============================================================================

const PromoCodeText = z
  .string()
  .trim()
  .transform((c) => c.toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9][A-Z0-9_-]{2,39}$/, "3–40 letters, digits, - or _"));

export const PromoApplySchema = z.object({ code: PromoCodeText });

export const PromoCodeCreateSchema = z
  .object({
    code: PromoCodeText,
    kind: z.enum(["percent_off", "amount_off", "free_pro"]),
    audience: z.enum(["founder", "creator", "student", "partner", "general"]).default("general"),
    percentOff: z.number().int().min(1).max(100).optional(),
    amountOffCents: z.number().int().min(1).max(100_000).optional(),
    duration: z.enum(["once", "repeating", "forever"]).optional(),
    durationMonths: z.number().int().min(1).max(36).optional(),
    freeMonths: z.number().int().min(1).max(36).optional(),
    maxRedemptions: z.number().int().min(1).max(1_000_000).optional(),
    expiresAt: z.string().datetime().optional(),
    assignedEmail: z.string().email().transform((e) => e.toLowerCase()).optional(),
    note: z.string().max(500).optional(),
  })
  .superRefine((v, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    if (v.kind === "percent_off" && !v.percentOff) fail("percentOff is required for a percent-off code");
    if (v.kind === "amount_off" && !v.amountOffCents) fail("amountOffCents is required for an amount-off code");
    if (v.kind === "free_pro" && !v.freeMonths) fail("freeMonths is required for a free-Pro code");
    if (v.kind !== "free_pro" && !v.duration) fail("duration is required for a discount");
    if (v.duration === "repeating" && !v.durationMonths) fail("durationMonths is required when duration is repeating");
  });
export type PromoCodeCreate = z.infer<typeof PromoCodeCreateSchema>;

// --- Partners (creators and influencers) ---------------------------------------

/** The audience offer that can come with a partner's code (same code). */
export const PartnerDiscountSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("free_pro"), freeMonths: z.number().int().min(1).max(36) }),
    z.object({
      kind: z.literal("percent_off"),
      percentOff: z.number().int().min(1).max(100),
      duration: z.enum(["once", "repeating", "forever"]),
      durationMonths: z.number().int().min(1).max(36).optional(),
    }),
  ])
  .refine(
    (v) => v.kind !== "percent_off" || v.duration !== "repeating" || v.durationMonths,
    "durationMonths is required when duration is repeating",
  );
export type PartnerDiscount = z.infer<typeof PartnerDiscountSchema>;

const PartnerFields = {
  name: z.string().trim().min(1).max(100),
  kind: z.enum(PARTNER_KINDS),
  email: z
    .string()
    .trim()
    .transform((e) => e.toLowerCase() || null)
    .pipe(z.string().email().nullable())
    .nullable()
    .optional(),
  commissionPercent: z.number().int().min(0).max(100),
  /** null = for as long as the person pays. */
  commissionMonths: z.number().int().min(1).max(60).nullable(),
  note: z
    .string()
    .trim()
    .max(500)
    .transform((s) => s || null)
    .nullable()
    .optional(),
};

/** Add a partner. Leave `code` out to have one made from the name (PRIYA, PRIYA2…). */
export const PartnerCreateSchema = z.object({
  ...PartnerFields,
  kind: PartnerFields.kind.default("creator"),
  commissionPercent: PartnerFields.commissionPercent.default(30),
  commissionMonths: PartnerFields.commissionMonths.default(12),
  code: PromoCodeText.optional(),
  discount: PartnerDiscountSchema.optional(),
});
export type PartnerCreate = z.infer<typeof PartnerCreateSchema>;

/** Edit a partner. The code can't change: it's already in their posts. */
export const PartnerUpdateSchema = z
  .object({
    name: PartnerFields.name.optional(),
    kind: PartnerFields.kind.optional(),
    email: PartnerFields.email,
    commissionPercent: PartnerFields.commissionPercent.optional(),
    commissionMonths: PartnerFields.commissionMonths.optional(),
    note: PartnerFields.note,
    enabled: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to change.");
export type PartnerUpdate = z.infer<typeof PartnerUpdateSchema>;
export * from "./admin";

// --- Admin portal inputs -------------------------------------------------------

/** Give or extend Pro by hand: months are added after any grant still running. */
export const AdminGrantSchema = z.object({
  months: z.number().int().min(1).max(36),
  reason: z.string().trim().min(3, "Say why, for the audit log.").max(200),
});
export type AdminGrantInput = z.infer<typeof AdminGrantSchema>;

/** Cancel a subscription now (not at the period end), optionally refunding the last payment. */
export const AdminCancelSchema = z.object({
  refundLastPayment: z.boolean(),
  reason: z.string().trim().min(3, "Say why, for the audit log.").max(200),
});
export type AdminCancelInput = z.infer<typeof AdminCancelSchema>;

/** Optional text field: trimmed, and empty means "clear it" (null). */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => s || null)
    .nullable()
    .optional();

/** What staff can set on a student email ending besides the ending itself. */
const StudentDomainDetails = {
  label: optionalText(100),
  university: optionalText(200),
  /** ISO 3166-1 alpha-2 ("GB"); the country name is filled in from it. */
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .transform((s) => s || null)
    .pipe(z.string().regex(/^[A-Z]{2}$/, "Two-letter country code, like GB").nullable())
    .nullable()
    .optional(),
  region: optionalText(100),
  website: z
    .string()
    .trim()
    .transform((s) => s || null)
    .pipe(z.string().url("A full address, like https://www.ox.ac.uk").max(300).nullable())
    .nullable()
    .optional(),
};

/** An email ending for the student year, e.g. "edu", "ac.uk", "ox.ac.uk" (no leading dot). */
const StudentSuffix = z
  .string()
  .trim()
  .toLowerCase()
  .transform((s) => s.replace(/^[.@]+/, ""))
  .pipe(z.string().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)*$/, "Like edu, ac.uk or ox.ac.uk").max(100));

export const StudentDomainCreateSchema = z.object({ suffix: StudentSuffix, ...StudentDomainDetails });
export type StudentDomainCreate = z.infer<typeof StudentDomainCreateSchema>;

/** Edit one ending: the ending itself, any of its details, or switch it on/off. */
export const StudentDomainUpdateSchema = z
  .object({ suffix: StudentSuffix.optional(), enabled: z.boolean().optional(), ...StudentDomainDetails })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to change.");
export type StudentDomainUpdate = z.infer<typeof StudentDomainUpdateSchema>;
export * from "./brand-marks";
export * from "./octopus";
export * from "./watermark";


// --- Follow-ups CRM (admin) ------------------------------------------------------

/** Change a person's status and/or owner (null = nobody). */
export const CrmContactUpdateSchema = z
  .object({ status: z.enum(CRM_STATUSES).optional(), ownerUserId: z.string().min(1).max(64).nullable().optional() })
  .refine((v) => v.status !== undefined || v.ownerUserId !== undefined, "Nothing to change.");
export type CrmContactUpdate = z.infer<typeof CrmContactUpdateSchema>;

/** Log a conversation by hand: a LinkedIn message, a call, a note… */
export const CrmLogSchema = z.object({
  kind: z.enum(CRM_LOG_KINDS),
  body: z.string().trim().min(1, "Write what was said.").max(10_000),
  /** When it happened; defaults to now. Not in the future. */
  occurredAt: z
    .string()
    .datetime()
    .refine((d) => new Date(d).getTime() <= Date.now() + 60_000, "That's in the future.")
    .optional(),
});
export type CrmLogInput = z.infer<typeof CrmLogSchema>;

const IsoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "A date like 2026-10-24");

export const CrmFollowupCreateSchema = z.object({
  dueOn: IsoDay,
  note: z.string().trim().min(1, "Say what to do.").max(500),
  assignedToUserId: z.string().min(1).max(64).nullable().optional(),
});
export type CrmFollowupCreate = z.infer<typeof CrmFollowupCreateSchema>;

export const CrmFollowupUpdateSchema = z
  .object({ done: z.boolean().optional(), dueOn: IsoDay.optional(), note: z.string().trim().min(1).max(500).optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to change.");
export type CrmFollowupUpdate = z.infer<typeof CrmFollowupUpdateSchema>;

/** Send an email from Admin → Inbox. */
export const CrmEmailSchema = z.object({
  subject: z.string().trim().min(1, "Add a subject.").max(200),
  body: z.string().trim().min(1, "Write the message.").max(20_000),
});
export type CrmEmailInput = z.infer<typeof CrmEmailSchema>;
export * from "./clip-drafts";
