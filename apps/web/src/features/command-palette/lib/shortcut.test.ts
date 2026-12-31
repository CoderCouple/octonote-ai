import { describe, expect, it } from "vitest";

import { isPaletteShortcut } from "./shortcut";

/** A stand-in element: `closest` matches when it's inside `.occ-root`. */
const el = (inCanvas: boolean) => ({ closest: (s: string) => (inCanvas && s === ".occ-root" ? {} : null) });
const key = (over: Partial<Parameters<typeof isPaletteShortcut>[0]> = {}) => ({
  key: "k",
  metaKey: true,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  target: el(false) as unknown as EventTarget,
  ...over,
});

describe("isPaletteShortcut", () => {
  it("takes ⌘K and Ctrl+K (either case)", () => {
    expect(isPaletteShortcut(key())).toBe(true);
    expect(isPaletteShortcut(key({ metaKey: false, ctrlKey: true }))).toBe(true);
    expect(isPaletteShortcut(key({ key: "K" }))).toBe(true);
  });

  it("ignores K without a modifier, or with Shift / Alt", () => {
    expect(isPaletteShortcut(key({ metaKey: false }))).toBe(false);
    expect(isPaletteShortcut(key({ shiftKey: true }))).toBe(false);
    expect(isPaletteShortcut(key({ altKey: true }))).toBe(false);
    expect(isPaletteShortcut(key({ key: "j" }))).toBe(false);
  });

  it("leaves ⌘K to the canvas when it's pressed inside one", () => {
    expect(isPaletteShortcut(key({ target: el(true) as unknown as EventTarget }))).toBe(false);
  });

  it("works when the target isn't an element (window, document)", () => {
    expect(isPaletteShortcut(key({ target: null }))).toBe(true);
    expect(isPaletteShortcut(key({ target: {} as EventTarget }))).toBe(true);
  });
});
