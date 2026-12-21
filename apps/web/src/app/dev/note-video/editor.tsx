"use client";

import { useEffect, useState } from "react";
import { NotesEditor } from "@/features/notes/components/notes-editor";

/** Counts frames created, removed and loaded, and their resizes, on screen. */
export function FrameCounter() {
  const [stats, setStats] = useState({ created: 0, removed: 0, loads: 0, resizes: 0, last: [] as string[] });
  useEffect(() => {
    const frames = (n: Node) => (n instanceof Element ? [n, ...n.querySelectorAll("iframe")].filter((e) => e.tagName === "IFRAME") : []);
    const observer = new MutationObserver((ms) => {
      setStats((s) => {
        const next = { ...s, last: [...s.last] };
        for (const m of ms) {
          for (const n of m.addedNodes) for (const f of frames(n)) { next.created++; f.addEventListener("load", () => setStats((t) => ({ ...t, loads: t.loads + 1 }))); }
          for (const n of m.removedNodes) next.removed += frames(n).length;
          if (m.type === "attributes" && (m.target as Element).tagName === "IFRAME") { next.resizes++; next.last = [...next.last, (m.target as HTMLElement).style.height].slice(-4); }
        }
        return next;
      });
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["style"] });
    return () => observer.disconnect();
  }, []);
  return (
    <div style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 100, background: "#fee", font: "12px ui-monospace,monospace", padding: 6 }}>
      Test B · frames created {stats.created} · removed {stats.removed} · loads {stats.loads} · resizes {stats.resizes} · {stats.last.join(", ")}
    </div>
  );
}

export function Editor({ doc, markdown }: { doc: unknown; markdown?: string }) {
  return (
    <div className="h-svh w-screen overflow-hidden pt-8">
      <FrameCounter />
      <div className="reader-typography h-full" style={{ maxWidth: "none" }}>
        <NotesEditor pageId="pag_dev" initialContent={doc} workspaceId="wsp_dev" onEditorReady={(api) => markdown && api.insertMarkdownAtStart(markdown)} />
      </div>
    </div>
  );
}
