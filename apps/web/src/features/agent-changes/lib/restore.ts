/**
 * Undo for one agent change: put the content from before it back.
 *
 * With the item open in an editor here, the editor does it as a normal edit
 * (its autosave carries the revision). Otherwise it's saved straight to the
 * API on the revision the card last saw; when that's stale (someone changed it
 * again since) the card reads the current revision and saves on that, since
 * the person asked for this content back.
 */
import { ApiError } from "@octonote/api-client";
import { STALE_REVISION } from "@octonote/shared";
import type { AgentChange, ItemContent } from "./agent-changes-store";

export interface RestoreDeps {
  /** The editor's restorer for the item, when one is open in this tab. */
  restorer?: (before: ItemContent) => void;
  save: (change: AgentChange, before: ItemContent, baseRevision: number) => Promise<{ revision: number }>;
  latestRevision: (change: AgentChange) => Promise<number>;
}

/** Resolves to the item's new revision (null when an editor took it over). */
export async function restoreChange(change: AgentChange, deps: RestoreDeps): Promise<number | null> {
  const before = change.before;
  if (!before) throw new Error("This change can't be undone here.");
  if (deps.restorer) {
    deps.restorer(before);
    return null;
  }
  try {
    return (await deps.save(change, before, change.revision)).revision;
  } catch (err) {
    if (!(err instanceof ApiError && err.code === STALE_REVISION)) throw err;
    const current = await deps.latestRevision(change);
    return (await deps.save(change, before, current)).revision;
  }
}
