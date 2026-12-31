/** The class OctoCanvas puts on its container. */
const OCTODRAW_ROOT = ".occ-root";

type ShortcutEvent = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "target">;

/**
 * Whether a keydown should toggle the palette: ⌘K / Ctrl+K, except inside an
 * octodraw canvas, whose own ⌘K opens its Insert palette.
 */
export function isPaletteShortcut(e: ShortcutEvent): boolean {
  if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "k") return false;
  const target = e.target as { closest?: (selector: string) => unknown } | null;
  return !target?.closest?.(OCTODRAW_ROOT);
}
