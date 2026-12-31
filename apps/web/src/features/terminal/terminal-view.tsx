"use client";

/**
 * One session's xterm. Loaded client-only (the panel imports it with
 * next/dynamic). Renders with WebGL when the browser allows it and falls
 * back to xterm's DOM renderer otherwise (xterm 6 dropped the canvas
 * renderer, so DOM is the fallback). Fits itself to the panel and tells
 * the backend the new size.
 */
import "@xterm/xterm/css/xterm.css";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import { useTheme } from "next-themes";
import { useEffect, useRef } from "react";
import type { TerminalBackend } from "./lib/backend";
import { XTERM_FONT_FAMILY, xtermTheme } from "./lib/xterm-theme";
import { isTerminalToggleKey } from "./use-terminal-panel";

export default function TerminalView({
  backend,
  sessionId,
  active,
  attach,
}: {
  backend: TerminalBackend;
  sessionId: string;
  /** The pill that's selected; hidden views keep their state. */
  active: boolean;
  /** Hands the view its session's output (held output first). Returns detach. */
  attach: (sessionId: string, write: (data: string) => void) => () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const { resolvedTheme } = useTheme();
  const themeName = resolvedTheme === "dark" ? "dark" : "light";

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const term = new Terminal({
      fontFamily: XTERM_FONT_FAMILY,
      fontSize: 13,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
      // Keeps ANSI colours readable on the white page.
      minimumContrastRatio: 4.5,
      theme: xtermTheme(themeName),
      allowProposedApi: false,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(
      new WebLinksAddon((_event, uri) => {
        window.open(uri, "_blank", "noopener,noreferrer");
      }),
    );
    // Ctrl+` belongs to the panel, not the shell.
    term.attachCustomKeyEventHandler((e) => !isTerminalToggleKey(e));
    term.open(el);
    termRef.current = term;
    fitRef.current = fit;

    let disposed = false;
    void import("@xterm/addon-webgl")
      .then(({ WebglAddon }) => {
        if (disposed) return;
        const webgl = new WebglAddon();
        // A lost GPU context drops back to the DOM renderer.
        webgl.onContextLoss(() => webgl.dispose());
        term.loadAddon(webgl);
      })
      .catch(() => {
        // No WebGL here: the DOM renderer is already drawing.
      });

    const input = term.onData((data) => backend.write(sessionId, data));
    const resized = term.onResize(({ cols, rows }) => backend.resize(sessionId, cols, rows));
    const detach = attach(sessionId, (data) => term.write(data));

    let frame = 0;
    const refit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Hidden (another pill, or the panel closed): nothing to measure.
        if (disposed || el.clientWidth === 0 || el.clientHeight === 0) return;
        try {
          fit.fit();
        } catch {
          // Not laid out yet; the next resize fits it.
        }
      });
    };
    const observer = new ResizeObserver(refit);
    observer.observe(el);
    refit();

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      detach();
      input.dispose();
      resized.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
    // The theme updates in place below; a new session id is a new view.
  }, [backend, sessionId, attach]);

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = xtermTheme(themeName);
  }, [themeName]);

  useEffect(() => {
    if (!active) return;
    const id = requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
      } catch {
        // Not laid out yet.
      }
      termRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [active]);

  return <div ref={hostRef} className="size-full" data-session={sessionId} />;
}
