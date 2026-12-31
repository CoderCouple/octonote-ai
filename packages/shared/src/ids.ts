/**
 * Stripe-style prefixed IDs of the form `<prefix>_<uuid>`, stored as TEXT.
 * User IDs are built from the Supabase Auth subject so they stay in sync.
 */

export const ID_PREFIXES = {
  user: "usr",
  workspace: "wsp",
  workspaceMember: "mem",
  /** Folders (called notebooks before 2026-12-20; ids keep `ntb_`). */
  project: "ntb",
  /** A note and a canvas side by side. Older stacks keep their `prj_` ids (see `stackLegacy`). */
  stack: "stk",
  /** Stacks made before 2026-12-20 (when they were called projects). Never used for new ids. */
  stackLegacy: "prj",
  page: "pag",
  canvas: "cnv",
  canvasSnapshot: "snp",
  resourceShare: "shr",
  changeEvent: "evt",
  userPreference: "prf",
  studentEmailSuffix: "sfx",
  canvasFigure: "fig",
  resourceVote: "vot",
  cliToken: "tok",
  promoCode: "pmc",
  promoRedemption: "pmr",
  billingEvent: "bev",
  proGrant: "pgr",
  adminAudit: "adm",
  partner: "prt",
  partnerCommission: "pcm",
  crmEntry: "crm",
  crmFollowup: "fup",
  oauthClient: "occ",
  oauthRequest: "oar",
  oauthGrant: "ocg",
  oauthToken: "oat",
  supportGrant: "sag",
  supportSession: "sup",
  noteComment: "cmt",
  feedback: "fbk",
  video: "vid",
  chatThread: "cht",
  chatMessage: "chm",
  collection: "clc",
  clip: "clp",
  extensionConnectCode: "xcc",
  studioItem: "stu",
  deck: "dck",
  /** A folder inside a project (organisation only: never shared or published on its own). */
  folder: "fld",
  /** A saved version of a whole project (its items' revisions at one moment). */
  projectVersion: "ver",
  /** One stored snapshot of a note's, canvas's or deck's content. */
  itemRevision: "irv",
} as const;

export type IdPrefix = (typeof ID_PREFIXES)[keyof typeof ID_PREFIXES];

const PREFIX_REGEX = new RegExp(
  `^(${Object.values(ID_PREFIXES).join("|")})_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`,
);

// globalThis.crypto instead of node:crypto so this module also bundles for web and React Native.
export function generateId<P extends IdPrefix>(prefix: P): `${P}_${string}` {
  return `${prefix}_${globalThis.crypto.randomUUID()}` as `${P}_${string}`;
}

export function buildIdFromUuid<P extends IdPrefix>(prefix: P, uuid: string): `${P}_${string}` {
  return `${prefix}_${uuid}` as `${P}_${string}`;
}

export function isPrefixedId(value: unknown): value is string {
  return typeof value === "string" && PREFIX_REGEX.test(value);
}

export function hasPrefix(value: string, prefix: IdPrefix): boolean {
  return value.startsWith(`${prefix}_`);
}

/** FNV-1a. */
function fnv(text: string, seed: number): number {
  let h = seed;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * The figure's id in the API and in note embeds. Items already carrying a
 * `fig_` id (converted from older canvases) keep it; others get a stable id
 * derived from canvas + item id, so the same item always maps to the same
 * figure and copies on another canvas never collide.
 */
export function figureApiId(canvasId: string, itemId: string): string {
  if (/^fig_[0-9a-f-]{36}$/.test(itemId)) return itemId;
  const key = `${canvasId}:${itemId}`;
  const hex = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b]
    .map((seed) => fnv(key, seed).toString(16).padStart(8, "0"))
    .join("");
  return `fig_${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Both stack prefixes: `stk_` (new) and `prj_` (stacks made before the rename). */
export const STACK_ID_PREFIXES = [ID_PREFIXES.stack, ID_PREFIXES.stackLegacy] as const;

/** A stack's id, new (`stk_`) or old (`prj_`). */
export function isStackId(value: string): boolean {
  return STACK_ID_PREFIXES.some((p) => value.startsWith(`${p}_`));
}

/** A project's (folder's) id (`ntb_`). */
export function isProjectId(value: string): boolean {
  return value.startsWith(`${ID_PREFIXES.project}_`);
}

export type IdKind = "page" | "canvas" | "stack" | "project" | "deck";

/** The resource kind an id names, read from its prefix (`prj_` and `stk_` are both stacks), or null. */
export function kindOfId(value: string): IdKind | null {
  if (value.startsWith(`${ID_PREFIXES.page}_`)) return "page";
  if (value.startsWith(`${ID_PREFIXES.canvas}_`)) return "canvas";
  if (isStackId(value)) return "stack";
  if (isProjectId(value)) return "project";
  if (value.startsWith(`${ID_PREFIXES.deck}_`)) return "deck";
  return null;
}
