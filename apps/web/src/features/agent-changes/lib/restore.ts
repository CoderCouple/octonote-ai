/**
 * Undo for one agent change: put the content from before it back.
 *
 * With the item open in an editor here, the editor does it as a normal edit
 * (its autosave carries the revision; it refuses with ChangedSinceError when
 * it has unsaved edits). Otherwise it's saved straight to the API on the
 * revision the card last saw. When that's stale (someone changed it again
 * since) nothing is saved: the card reads the current revision and throws
 * ChangedSinceError with it, and only saves on that revision once the person
 * confirms (`confirmedRevision`). A save never goes over work nobody saw.
 */
import { ApiError } from "@octonote/api-client";
import { STALE_REVISION } from "@octonote/shared";
import { ChangedSinceError, type AgentChange, type ItemContent } from "./agent-changes-store";

export interface RestoreDeps {
  /** The editor's restorer for the item, when one is open in this tab. */
  restorer?: (before: ItemContent) => void;
  save: (change: AgentChange, before: ItemContent, baseRevision: number) => Promise<{ revision: number }>;
  latestRevision: (change: AgentChange) => Promise<number>;
}

/** Resolves to the item's new revision (null when an editor took it over). */
export async function restoreChange(
  change: AgentChange,
  deps: RestoreDeps,
  /** The revision the person agreed to undo over, after a ChangedSinceError. */
  confirmedRevision?: number,
): Promise<number | null> {
  const before = change.before;
  if (!before) throw new Error("This change can't be undone here.");
  if (change.editedSince) throw new ChangedSinceError(null);
  if (deps.restorer) {
    deps.restorer(before);
    return null;
  }
  try {
    return (await deps.save(change, before, confirmedRevision ?? change.revision)).revision;
  } catch (err) {
    if (!(err instanceof ApiError && err.code === STALE_REVISION)) throw err;
    throw new ChangedSinceError(await deps.latestRevision(change));
  }
}
