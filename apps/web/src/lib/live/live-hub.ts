/**
 * One live-updates stream per tab (GET /live), shared by every open editor.
 * Editors call `followLive(id, listener)`; the hub reopens the stream when
 * the set of followed ids changes, reconnects with backoff when it drops, and
 * drops the tab's own changes (same `liveSession`) before they reach anyone.
 *
 * It uses fetch, not EventSource, because the stream needs the bearer token.
 */
import { LIVE_MAX_ITEMS, LiveEventSchema, type LiveEvent } from "@octonote/shared";
import { env } from "@/env/client";
import { bearerToken, liveSession } from "@/lib/api/client-fetch";

export type LiveChange = Extract<LiveEvent, { type: "change" }>;
type Listener = (change: LiveChange) => void;

const listeners = new Map<string, Set<Listener>>();
let controller: AbortController | null = null;
let reopenTimer: ReturnType<typeof setTimeout> | null = null;
let failures = 0;

/** Follow changes to a note, canvas or deck. Returns the unfollow function. */
export function followLive(id: string, listener: Listener): () => void {
  let set = listeners.get(id);
  if (!set) listeners.set(id, (set = new Set()));
  set.add(listener);
  scheduleReopen(50);
  return () => {
    const s = listeners.get(id);
    s?.delete(listener);
    if (s && s.size === 0) {
      listeners.delete(id);
      scheduleReopen(50);
    }
  };
}

function scheduleReopen(ms: number) {
  if (typeof window === "undefined") return;
  if (reopenTimer) clearTimeout(reopenTimer);
  reopenTimer = setTimeout(() => {
    reopenTimer = null;
    void open();
  }, ms);
}

async function open() {
  controller?.abort();
  controller = null;
  const ids = [...listeners.keys()].slice(0, LIVE_MAX_ITEMS);
  if (ids.length === 0) return;
  const mine = new AbortController();
  controller = mine;
  try {
    const token = await bearerToken();
    const res = await fetch(`${env.NEXT_PUBLIC_API_URL.replace(/\/$/, "")}/live?items=${encodeURIComponent(ids.join(","))}`, {
      headers: { accept: "text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      cache: "no-store",
      signal: mine.signal,
    });
    if (!res.ok || !res.body) throw new Error(`live ${res.status}`);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let end: number;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        for (const line of frame.split("\n")) if (line.startsWith("data: ")) dispatch(line.slice(6));
      }
      failures = 0;
    }
    throw new Error("live stream ended");
  } catch {
    if (mine.signal.aborted || controller !== mine) return;
    // Back off 1 s, 2 s, 4 s … up to a minute; a hidden tab waits until it's shown.
    failures += 1;
    scheduleReopen(Math.min(60_000, 1000 * 2 ** Math.min(failures - 1, 6)));
  }
}

function dispatch(json: string) {
  let event: LiveEvent;
  try {
    event = LiveEventSchema.parse(JSON.parse(json));
  } catch {
    return;
  }
  if (event.type !== "change" || event.origin.session === liveSession) return;
  for (const listener of listeners.get(event.id) ?? []) listener(event);
}

if (typeof document !== "undefined") {
  // A tab coming back (laptop lid, network change) reconnects at once; the stream may be dead.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && listeners.size > 0) scheduleReopen(200);
  });
}

/** "Sunil via Claude Code", "Payal", "you in another tab". */
export function describeOrigin(origin: LiveChange["origin"], myUserId: string | null): string {
  const agent = AGENT_NAMES[origin.agent ?? ""] ?? origin.agent;
  const via = agent ?? (origin.via === "cli" ? "the CLI" : origin.via === "mcp" ? "an assistant app" : origin.via === "mobile" ? "the mobile app" : null);
  const who = origin.userId && origin.userId === myUserId ? "You" : (origin.name ?? "Someone");
  if (via) return `${who} via ${via}`;
  return who === "You" ? "You in another tab" : who;
}

const AGENT_NAMES: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "gemini-cli": "Gemini CLI",
  // Older terminal hosts sent the command name.
  claude: "Claude Code",
  gemini: "Gemini CLI",
};
