// The preload's bridge and the web app's declaration of it must be the same
// shape (the IDE terminal contract). `pnpm typecheck` fails here if either
// side changes alone; the runtime check covers the web's shape guard.
import { describe, expect, it } from "vitest";
import {
  getDesktopBridge,
  type OctonoteDesktopBridge as WebBridge,
} from "../../web/src/features/terminal/desktop-bridge";
import type { OctonoteDesktopBridge as DesktopBridge } from "../src/shared/contract";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameShape: Same<WebBridge, DesktopBridge> = true;
const sameOpen: Same<
  Parameters<WebBridge["terminal"]["open"]>[0],
  Parameters<DesktopBridge["terminal"]["open"]>[0]
> = true;

describe("desktop bridge contract", () => {
  it("matches the web app's declaration", () => {
    expect(sameShape && sameOpen).toBe(true);
  });

  it("a bridge built like the preload's passes the web's shape check", () => {
    const noop = () => undefined;
    const bridge: DesktopBridge = {
      version: "0.1.0",
      platform: "darwin",
      terminal: {
        open: async () => "s1",
        write: noop,
        resize: noop,
        close: noop,
        onData: () => noop,
        onExit: () => noop,
      },
      agents: { detect: async () => ({ claude: true, codex: false, gemini: false }) },
    };
    expect(getDesktopBridge({ octonoteDesktop: bridge })).toBe(bridge);
    expect(getDesktopBridge({ octonoteDesktop: { terminal: {} } })).toBeNull();
  });
});
