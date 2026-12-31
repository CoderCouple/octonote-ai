/**
 * This tab's record of what agents (the CLI, assistant apps, Claude Code,
 * Codex…) changed in the items it follows, for the review card.
 *
 * One module-level store per tab, so it lasts the session. Open editors
 * report every remote change they load (`reportRemoteApply`, with the
 * document from just before it) and register a `restorer` that puts an old
 * document back as a normal edit; items without an editor here are followed
 * by the card itself. While a card is shown, editors leave the "Updated by …
 * · Undo" toast to it (`reportRemoteApply` returns true).
 *
 * Saves made from this tab never come back on the live stream, so editors
 * also call `markLocalEdit` after each save: from then on an Undo would take
 * the person's own work with it, so the card stops offering one.
 *
 * No React or network here, so the grouping is tested on its own.
 */
import type { LiveOrigin } from "@octonote/shared";
import { countCanvasChanges, countNoteChanges, type ChangeCounts } from "./diff";

export type AgentChangeKind = "page" | "canvas";

/** A note's or canvas's content at one revision. */
export interface ItemContent {
  /** Note: the `{ blocks }` document; canvas: the octodraw document. */
  document: unknown;
  /** A note's markdown, when known (saved with an Undo that goes straight to the API). */
  contentMd?: string;
}

export interface AgentChange {
  id: string;
  kind: AgentChangeKind;
  /** Who made the latest change (the card labels it). */
  origin: LiveOrigin;
  /** Agent + person: one group per agent per person. */
  groupKey: string;
  /** Before the agent's first change this session; null when this tab never saw it. */
  before: ItemContent | null;
  after: ItemContent;
  /** The item's revision after the latest change. */
  revision: number;
  /** Changes folded into this entry. */
  times: number;
  counts: ChangeCounts;
  at: string;
  /** Edited in this tab since: Undo would wipe that, so it isn't offered. */
  editedSince: boolean;
}

export interface AgentGroup {
  key: string;
  origin: LiveOrigin;
  changes: AgentChange[];
}

/** A change made by an agent rather than a person in an editor. */
export function isAgentOrigin(origin: LiveOrigin): boolean {
  return origin.via === "cli" || origin.via === "mcp" || !!origin.agent;
}

export function agentGroupKey(origin: LiveOrigin): string {
  return `${origin.userId ?? "?"}|${origin.agent ?? origin.via}`;
}

const AGENT_NAMES: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "gemini-cli": "Gemini CLI",
  // Older terminal hosts sent the command name.
  claude: "Claude Code",
  gemini: "Gemini CLI",
};

/** "Claude Code for Sunil", "An assistant app for Payal", "The CLI". */
export function agentLabel(origin: LiveOrigin): string {
  const agent =
    AGENT_NAMES[origin.agent ?? ""] ??
    origin.agent ??
    (origin.via === "mcp" ? "An assistant app" : origin.via === "cli" ? "The CLI" : "An agent");
  return origin.name ? `${agent} for ${origin.name}` : agent;
}

export function countsFor(kind: AgentChangeKind, before: ItemContent | null, after: ItemContent): ChangeCounts {
  if (!before) return { added: 0, removed: 0, changed: 0 };
  return kind === "page" ? countNoteChanges(before.document, after.document) : countCanvasChanges(before.document, after.document);
}

/**
 * Folds one agent change into the pending list: a later change to the same
 * item keeps the first `before` (Undo goes back to before the agent started)
 * and moves the entry to whoever changed it last.
 *
 * Reports can arrive late or twice (a conflict lists the change, "Load theirs"
 * then reports it again with the editor's document): an older revision is
 * ignored (the same map comes back), the same revision only fills in a
 * missing `before`. After the person edited the item here, a new agent
 * change starts a fresh entry whose `before` includes their edits.
 */
export function foldChange(
  pending: ReadonlyMap<string, AgentChange>,
  next: { id: string; kind: AgentChangeKind; origin: LiveOrigin; before: ItemContent | null; after: ItemContent; revision: number; at: string },
): ReadonlyMap<string, AgentChange> {
  const found = pending.get(next.id);
  if (found && next.revision < found.revision) return pending;
  const prev = found && !found.editedSince ? found : undefined;
  const sameRevision = !!prev && prev.revision === next.revision;
  const before = prev ? (prev.before ?? next.before) : next.before;
  const out = new Map(pending);
  out.delete(next.id); // re-inserted last, so the newest sits at the end
  out.set(next.id, {
    id: next.id,
    kind: next.kind,
    origin: next.origin,
    groupKey: agentGroupKey(next.origin),
    before,
    after: next.after,
    revision: next.revision,
    times: (prev?.times ?? 0) + (sameRevision ? 0 : 1),
    counts: countsFor(next.kind, before, next.after),
    at: next.at,
    editedSince: false,
  });
  return out;
}

/** Pending changes grouped by agent, the most recently active agent first. */
export function groupChanges(pending: Iterable<AgentChange>): AgentGroup[] {
  const groups = new Map<string, AgentGroup>();
  for (const change of pending) {
    let group = groups.get(change.groupKey);
    if (!group) groups.set(change.groupKey, (group = { key: change.groupKey, origin: change.origin, changes: [] }));
    group.changes.push(change);
    group.origin = change.origin;
  }
  const latest = (g: AgentGroup) => g.changes.reduce((t, c) => (c.at > t ? c.at : t), "");
  return [...groups.values()]
    .map((g) => ({ ...g, changes: [...g.changes].sort((a, b) => (a.at < b.at ? 1 : -1)) }))
    .sort((a, b) => (latest(a) < latest(b) ? 1 : -1));
}

// ---------------------------------------------------------------------------
// The tab's store
// ---------------------------------------------------------------------------

/**
 * Thrown by an Undo that would take newer work with it: an editor with
 * unsaved edits (`revision` null), or a save refused because the item moved
 * on to `revision` since. The card asks before saving over that.
 */
export class ChangedSinceError extends Error {
  constructor(readonly revision: number | null) {
    super("Changed again since.");
    this.name = "ChangedSinceError";
  }
}

/** Puts old content back as a normal edit; throws ChangedSinceError when that would drop unsaved edits. */
type Restorer = (before: ItemContent) => void;

let pending: ReadonlyMap<string, AgentChange> = new Map();
/** Last content this tab knows per item (for items without an editor here). */
const snapshots = new Map<string, ItemContent & { revision: number }>();
const titles = new Map<string, string>();
const restorers = new Map<string, Restorer>();
/** Called when an editor for the item closes, so the card can refresh its snapshot. */
const closeWatchers = new Set<(id: string) => void>();
const subscribers = new Set<() => void>();
let cardsShown = 0;

function emit() {
  for (const fn of subscribers) fn();
}

export const agentChangesStore = {
  subscribe(fn: () => void): () => void {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  },
  /** Stable between changes (for useSyncExternalStore). */
  getPending(): ReadonlyMap<string, AgentChange> {
    return pending;
  },
  title(id: string): string | undefined {
    return titles.get(id);
  },
  setTitle(id: string, title: string) {
    if (titles.get(id) === title) return;
    titles.set(id, title);
    emit();
  },

  /** A card mounted: editors stop showing their own toast for agent changes. */
  showCard(): () => void {
    cardsShown += 1;
    return () => {
      cardsShown = Math.max(0, cardsShown - 1);
    };
  },
  cardShown(): boolean {
    return cardsShown > 0;
  },

  /**
   * An open editor loaded a change made elsewhere. Returns true when the
   * review card takes care of telling the person (skip the toast).
   */
  reportRemoteApply(change: {
    id: string;
    kind: AgentChangeKind;
    origin: LiveOrigin;
    /** Null when this tab doesn't know it (the change can't be undone here). */
    before: ItemContent | null;
    after: ItemContent;
    revision: number;
    at?: string;
  }): boolean {
    const snap = snapshots.get(change.id);
    if (!snap || snap.revision <= change.revision) snapshots.set(change.id, { ...change.after, revision: change.revision });
    if (!isAgentOrigin(change.origin)) {
      // A person changed it after the agent: an Undo would take their work too.
      const found = pending.get(change.id);
      if (found && found.revision <= change.revision) agentChangesStore.dismiss(change.id);
      return false;
    }
    const next = foldChange(pending, { ...change, at: change.at ?? new Date().toISOString() });
    if (next !== pending) {
      pending = next;
      emit();
    }
    return cardsShown > 0;
  },

  /**
   * This tab saved the item (the person's own edit, which the live stream
   * never sends back here): its pending change can't be undone safely any more.
   */
  markLocalEdit(id: string) {
    const found = pending.get(id);
    if (!found || found.editedSince) return;
    const out = new Map(pending);
    out.set(id, { ...found, editedSince: true });
    pending = out;
    emit();
  },

  /** Editors: how to put old content back as a normal (saved) edit. */
  registerRestorer(id: string, restore: Restorer): () => void {
    restorers.set(id, restore);
    return () => {
      if (restorers.get(id) !== restore) return;
      restorers.delete(id);
      // Its last saves were made from this tab, which the live stream skips.
      snapshots.delete(id);
      for (const fn of closeWatchers) fn(id);
    };
  },
  restorer(id: string): Restorer | undefined {
    return restorers.get(id);
  },
  onEditorClosed(fn: (id: string) => void): () => void {
    closeWatchers.add(fn);
    return () => closeWatchers.delete(fn);
  },

  snapshot(id: string) {
    return snapshots.get(id);
  },
  setSnapshot(id: string, content: ItemContent & { revision: number }) {
    snapshots.set(id, content);
  },

  /** Keep both / after an Undo: drop the entry. */
  dismiss(id: string) {
    if (!pending.has(id)) return;
    const out = new Map(pending);
    out.delete(id);
    pending = out;
    emit();
  },
  /** Keep everything and close the card. */
  dismissAll() {
    if (pending.size === 0) return;
    pending = new Map();
    emit();
  },
  dismissGroup(key: string) {
    const next = new Map([...pending].filter(([, c]) => c.groupKey !== key));
    if (next.size === pending.size) return;
    pending = next;
    emit();
  },

  /** Tests only. */
  reset() {
    pending = new Map();
    snapshots.clear();
    titles.clear();
    restorers.clear();
    closeWatchers.clear();
    cardsShown = 0;
    emit();
  },
};
