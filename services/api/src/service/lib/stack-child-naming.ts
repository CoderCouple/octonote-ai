/**
 * Single source of truth for how stack-child resources (the
 * 1:1 page + canvas attached to every stack) derive their titles
 * from the parent stack name.
 *
 * Lifecycle contract:
 *   - On stack create, child titles default to `<stackName> | <Role>`.
 *   - On stack rename, child titles are re-derived only when the
 *     child's current title still matches the OLD expected pattern.
 *     A child the user has hand-edited stays put (sticky opt-out).
 *
 * Separator is `" | "` (space + pipe + space). Pipes essentially
 * never appear in human-typed stack names, so the round-trip is
 * unambiguous; the space-padding lifts the divider visually in
 * sidebars and breadcrumbs.
 */

export type StackChildRole = "Note" | "Canvas";

const SEPARATOR = " | ";

export function expectedChildTitle(
  stackName: string,
  role: StackChildRole,
): string {
  return `${stackName}${SEPARATOR}${role}`;
}

/**
 * Returns true when the child's current title is exactly what we'd
 * have generated for `stackName + role` — i.e. the user has not
 * hand-edited it and the cascade-rename should overwrite.
 */
export function isAutoTitle(
  currentTitle: string | null | undefined,
  stackName: string,
  role: StackChildRole,
): boolean {
  if (!currentTitle) return false;
  return currentTitle === expectedChildTitle(stackName, role);
}
