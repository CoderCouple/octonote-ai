/** The fields an update touched, for the change log and live events (never `baseRevision`). */
export function changedFields(patch: object): string[] {
  return Object.keys(patch).filter((k) => k !== "baseRevision" && (patch as Record<string, unknown>)[k] !== undefined);
}
