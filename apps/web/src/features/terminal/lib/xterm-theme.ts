/**
 * xterm themes from our design tokens: the terminal sits on the page's own
 * surface (white in light, near-black in dark), ink-coloured text and cursor,
 * selection in the hover grey. Monochrome like the rest of the app; ANSI
 * hues stay for programs that use them (Claude Code's diffs, git), drawn
 * from the code palette in dark and left to xterm's minimum-contrast
 * adjustment in light so they stay readable on white.
 */
import { font, themes as tokens, type ThemeName } from "@octonote/design-tokens";
import type { ITheme } from "@xterm/xterm";

export function xtermTheme(name: ThemeName): ITheme {
  const c = tokens[name];
  const base: ITheme = {
    background: c.background,
    foreground: c.foreground,
    cursor: c["foreground-strong"],
    cursorAccent: c.background,
    selectionBackground: c.input,
    selectionInactiveBackground: c.muted,
    scrollbarSliderBackground: c.border,
    scrollbarSliderHoverBackground: c.input,
    scrollbarSliderActiveBackground: c.ring,
    red: c.destructive,
    brightRed: c.destructive,
  };
  if (name === "dark") {
    return {
      ...base,
      black: c.muted,
      brightBlack: c["foreground-subtle"],
      white: c.foreground,
      brightWhite: c["foreground-strong"],
      green: c["code-meta"],
      brightGreen: c["code-meta"],
      yellow: c["code-variable"],
      brightYellow: c["code-variable"],
      blue: c["code-number"],
      brightBlue: c["code-string"],
      magenta: c["code-title"],
      brightMagenta: c["code-title"],
      cyan: c["code-string"],
      brightCyan: c["code-string"],
    };
  }
  // On white, "white" text would vanish: map it to the muted inks.
  return {
    ...base,
    black: c["foreground-strong"],
    brightBlack: c["muted-foreground"],
    white: c["muted-foreground"],
    brightWhite: c["foreground-subtle"],
  };
}

export const XTERM_FONT_FAMILY = font.mono;
