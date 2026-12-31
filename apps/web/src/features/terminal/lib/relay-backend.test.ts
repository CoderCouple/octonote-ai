import { afterEach, describe, expect, it, vi } from "vitest";
import { parseHostFrame, relaySocketUrl } from "./protocol";
import { RelayBackend, listRelayHosts, type SocketLike } from "./relay-backend";

/** A WebSocket stand-in: records what was sent, lets the test play the relay. */
class FakeSocket implements SocketLike {
  readyState = 0;
  sent: Array<Record<string, unknown>> = [];
  closed = false;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  /** Answer every `attach` with `attached`, as the relay does for a connected host. */
  autoAttach = true;
  constructor(readonly url: string) {}
  send(data: string) {
    const frame = JSON.parse(data);
    this.sent.push(frame);
    if (frame.type === "attach" && this.autoAttach) {
      queueMicrotask(() => this.reply({ type: "attached", hostId: frame.hostId, name: "Mac", platform: "darwin" }));
    }
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  // Relay side.
  accept() {
    this.readyState = 1;
    this.onopen?.({});
  }
  reply(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({});
  }
  types() {
    return this.sent.map((f) => f.type);
  }
}

function setup(overrides: { token?: string | null; getToken?: () => Promise<string | null> } = {}) {
  const sockets: FakeSocket[] = [];
  let n = 0;
  const backend = new RelayBackend({
    url: "wss://api.test/terminal/ws",
    hostId: "host-1",
    hostName: "Sunil's Mac",
    getToken: overrides.getToken ?? (async () => ("token" in overrides ? overrides.token! : "sb-access-token")),
    createSocket: (url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
    newSessionId: () => `s${++n}`,
    openTimeoutMs: 1000,
  });
  return { backend, sockets };
}

/** Lets the backend's awaits (token, socket open) run. */
const tick = () => new Promise((r) => setTimeout(r, 0));

async function openSession(env: ReturnType<typeof setup>, opts = {}) {
  const opening = env.backend.open({ cols: 80, rows: 24, ...opts });
  await tick();
  const socket = env.sockets.at(-1)!;
  if (socket.readyState === 0) socket.accept();
  await tick();
  const frame = socket.sent.findLast((f) => f.type === "open")!;
  socket.reply({ type: "opened", sessionId: frame.sessionId });
  return { id: await opening, socket };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("RelayBackend", () => {
  it("connects nowhere until a session is opened", async () => {
    const env = setup();
    await tick();
    expect(env.sockets).toHaveLength(0);
  });

  it("sends the token first, then attach, then open with the contract's shape", async () => {
    const env = setup();
    const { id, socket } = await openSession(env, {
      command: "claude",
      project: { id: "ntb_1", name: "Research" },
    });
    expect(id).toBe("s1");
    expect(socket.url).toBe("wss://api.test/terminal/ws");
    expect(socket.sent).toEqual([
      { type: "auth", token: "sb-access-token" },
      { type: "attach", hostId: "host-1" },
      {
        type: "open",
        sessionId: "s1",
        cols: 80,
        rows: 24,
        cwd: null,
        command: "claude",
        project: { id: "ntb_1", name: "Research" },
      },
    ]);
  });

  it("reuses one socket for several sessions", async () => {
    const env = setup();
    await openSession(env);
    const second = await openSession(env);
    expect(env.sockets).toHaveLength(1);
    expect(second.id).toBe("s2");
    expect(second.socket.types().filter((t) => t === "auth")).toHaveLength(1);
  });

  it("refuses to connect without a token", async () => {
    const env = setup({ token: null });
    await expect(env.backend.open({ cols: 80, rows: 24 })).rejects.toThrow(/sign in/i);
    expect(env.sockets).toHaveLength(0);
  });

  it("routes output and exit by session, ignoring unknown ones", async () => {
    const env = setup();
    const { id, socket } = await openSession(env);
    const data = vi.fn();
    const exit = vi.fn();
    env.backend.onData(data);
    env.backend.onExit(exit);
    socket.reply({ type: "output", sessionId: id, data: "$ " });
    socket.reply({ type: "output", sessionId: "someone-else", data: "secret" });
    socket.reply({ type: "exit", sessionId: id, code: 0 });
    socket.reply({ type: "output", sessionId: id, data: "late" });
    expect(data.mock.calls).toEqual([[id, "$ "]]);
    expect(exit.mock.calls).toEqual([[id, 0]]);
  });

  it("sends input, resize and close only for open sessions", async () => {
    const env = setup();
    const { id, socket } = await openSession(env);
    socket.sent = [];
    env.backend.write(id, "ls\r");
    env.backend.resize(id, 100, 30);
    env.backend.write("nope", "rm -rf /\r");
    env.backend.close(id);
    env.backend.write(id, "after close");
    expect(socket.sent).toEqual([
      { type: "input", sessionId: id, data: "ls\r" },
      { type: "resize", sessionId: id, cols: 100, rows: 30 },
      { type: "close", sessionId: id },
    ]);
  });

  it("splits a big paste into frames under the relay's cap", async () => {
    const env = setup();
    const { id, socket } = await openSession(env);
    socket.sent = [];
    const paste = "x".repeat(40_000);
    env.backend.write(id, paste);
    const frames = socket.sent.filter((f) => f.type === "input");
    expect(frames.length).toBe(3);
    expect(frames.map((f) => f.data).join("")).toBe(paste);
    for (const f of frames) expect(JSON.stringify(f).length).toBeLessThan(64 * 1024);
  });

  it("rejects an open the host refuses", async () => {
    const env = setup();
    const opening = env.backend.open({ cols: 80, rows: 24 });
    await tick();
    env.sockets[0].accept();
    await tick();
    env.sockets[0].reply({ type: "error", sessionId: "s1", message: "Too many terminals" });
    await expect(opening).rejects.toThrow("Too many terminals");
  });

  it("fails every waiting open on a connection-level error (e.g. another person's host)", async () => {
    const env = setup();
    const errors = vi.fn();
    env.backend.onError(errors);
    const opening = env.backend.open({ cols: 80, rows: 24 });
    await tick();
    env.sockets[0].accept();
    await tick();
    env.sockets[0].reply({ type: "error", message: "No such computer" });
    await expect(opening).rejects.toThrow("No such computer");
    expect(errors).toHaveBeenCalledWith("No such computer", undefined);
  });

  it("times out when the host never answers, and closes it if it opens later", async () => {
    vi.useFakeTimers();
    const env = setup();
    const opening = env.backend.open({ cols: 80, rows: 24 });
    const caught = opening.catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(0);
    env.sockets[0].accept();
    await vi.advanceTimersByTimeAsync(1000);
    expect(((await caught) as Error).message).toMatch(/didn't answer/);
    expect(env.sockets[0].sent.at(-1)).toEqual({ type: "close", sessionId: "s1" });
    env.sockets[0].sent = [];
    env.sockets[0].reply({ type: "opened", sessionId: "s1" });
    expect(env.sockets[0].sent).toEqual([{ type: "close", sessionId: "s1" }]);
  });

  it("ends every session when the connection drops, and reconnects with a fresh token next time", async () => {
    const env = setup();
    const { id, socket } = await openSession(env);
    const exit = vi.fn();
    const errors = vi.fn();
    env.backend.onExit(exit);
    env.backend.onError(errors);
    socket.drop();
    expect(exit).toHaveBeenCalledWith(id, -1);
    expect(errors).toHaveBeenCalledWith("Lost the connection to Sunil's Mac.", undefined);
    const again = await openSession(env);
    expect(env.sockets).toHaveLength(2);
    expect(again.socket.types().slice(0, 2)).toEqual(["auth", "attach"]);
  });

  it("waits for the relay to confirm attach before sending open", async () => {
    const env = setup();
    const opening = env.backend.open({ cols: 80, rows: 24 });
    await tick();
    const socket = env.sockets[0];
    socket.autoAttach = false;
    socket.accept();
    await tick();
    expect(socket.types()).toEqual(["auth", "attach"]);
    socket.reply({ type: "attached", hostId: "host-1" });
    await tick();
    expect(socket.types()).toEqual(["auth", "attach", "open"]);
    socket.reply({ type: "opened", sessionId: "s1" });
    expect(await opening).toBe("s1");
  });

  it("rejects the open when the relay refuses the attach", async () => {
    const env = setup();
    const opening = env.backend.open({ cols: 80, rows: 24 });
    await tick();
    const socket = env.sockets[0];
    socket.autoAttach = false;
    socket.accept();
    await tick();
    socket.reply({ type: "error", message: "That computer isn't connected." });
    await expect(opening).rejects.toThrow("That computer isn't connected.");
    expect(socket.types()).not.toContain("open");
  });

  it("ends its sessions when the host drops, and attaches again on the same socket", async () => {
    const env = setup();
    const a = await openSession(env);
    const b = await openSession(env);
    const exit = vi.fn();
    const errors = vi.fn();
    env.backend.onExit(exit);
    env.backend.onError(errors);
    // What the relay's removeHost sends: one error per session, then one without.
    a.socket.reply({ type: "error", sessionId: a.id, message: "Sunil's Mac disconnected." });
    a.socket.reply({ type: "error", sessionId: b.id, message: "Sunil's Mac disconnected." });
    a.socket.reply({ type: "error", message: "Sunil's Mac disconnected." });
    expect(exit.mock.calls).toEqual([
      [a.id, -1],
      [b.id, -1],
    ]);
    expect(errors).toHaveBeenLastCalledWith("Sunil's Mac disconnected.", undefined);
    // Gone sessions take no more input.
    a.socket.sent = [];
    env.backend.write(a.id, "ls\r");
    expect(a.socket.sent).toEqual([]);
    // The host came back: the next open re-attaches on the still-open socket.
    const again = await openSession(env);
    expect(env.sockets).toHaveLength(1);
    expect(again.socket.types()).toEqual(["attach", "open"]);
  });

  it("ends a running session the relay reports an error for", async () => {
    const env = setup();
    const { id, socket } = await openSession(env);
    const exit = vi.fn();
    const errors = vi.fn();
    env.backend.onExit(exit);
    env.backend.onError(errors);
    socket.reply({ type: "error", sessionId: id, message: "No such terminal." });
    expect(errors).toHaveBeenCalledWith("No such terminal.", id);
    expect(exit).toHaveBeenCalledWith(id, -1);
  });

  it("sends a fresh token before the current one expires", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-30T10:00:00Z"));
    const now = Date.now();
    const jwt = (expMs: number) =>
      `x.${btoa(JSON.stringify({ exp: Math.floor(expMs / 1000) })).replace(/=+$/, "")}.sig`;
    const tokens = [jwt(now + 3_600_000), jwt(now + 7_200_000)];
    let calls = 0;
    const env = setup({ getToken: async () => tokens[Math.min(calls++, tokens.length - 1)] });
    const opening = env.backend.open({ cols: 80, rows: 24 });
    await vi.advanceTimersByTimeAsync(0);
    const socket = env.sockets[0];
    socket.accept();
    await vi.advanceTimersByTimeAsync(0);
    socket.reply({ type: "opened", sessionId: "s1" });
    await opening;
    expect(socket.sent.filter((f) => f.type === "auth")).toEqual([{ type: "auth", token: tokens[0] }]);
    // A minute before the first token's end, the second goes out on the same socket.
    await vi.advanceTimersByTimeAsync(3_600_000 - 60_000 - 1);
    expect(socket.sent.filter((f) => f.type === "auth")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(socket.sent.filter((f) => f.type === "auth")).toEqual([
      { type: "auth", token: tokens[0] },
      { type: "auth", token: tokens[1] },
    ]);
    expect(env.sockets).toHaveLength(1);
    // No more refreshes once the socket is gone.
    env.backend.dispose();
    await vi.advanceTimersByTimeAsync(7_200_000);
    expect(socket.sent.filter((f) => f.type === "auth")).toHaveLength(2);
  });

  it("closes the socket and starts nothing when disposed mid-connect", async () => {
    const env = setup();
    const opening = env.backend.open({ cols: 80, rows: 24 });
    await tick();
    env.backend.dispose();
    const socket = env.sockets[0];
    socket.accept();
    await expect(opening).rejects.toThrow(/closed/);
    expect(socket.closed).toBe(true);
    expect(socket.types()).not.toContain("open");
    expect(socket.types()).not.toContain("auth");
  });

  it("closes the socket and starts nothing when disposed while attaching", async () => {
    const env = setup();
    const opening = env.backend.open({ cols: 80, rows: 24 });
    await tick();
    const socket = env.sockets[0];
    socket.autoAttach = false;
    socket.accept();
    await tick();
    env.backend.dispose();
    socket.reply({ type: "attached", hostId: "host-1" });
    await expect(opening).rejects.toThrow(/closed/);
    expect(socket.closed).toBe(true);
    expect(socket.types()).not.toContain("open");
  });

  it("keeps escape-heavy input frames under the relay's cap, without splitting surrogate pairs", async () => {
    const env = setup();
    const { id, socket } = await openSession(env);
    socket.sent = [];
    // Each "\u001b" becomes 6 bytes of JSON and each backslash 2: 16K characters would be ~96 KB.
    const paste = "\u001b[31m\\".repeat(10_000) + "😀".repeat(20_000);
    env.backend.write(id, paste);
    const frames = socket.sent.filter((f) => f.type === "input");
    expect(frames.map((f) => f.data).join("")).toBe(paste);
    const encoder = new TextEncoder();
    for (const f of frames) {
      expect(encoder.encode(JSON.stringify(f)).length).toBeLessThan(64 * 1024);
      const data = f.data as string;
      expect(/[\uD800-\uDBFF]$/.test(data)).toBe(false);
      expect(/^[\uDC00-\uDFFF]/.test(data)).toBe(false);
    }
  });

  it("dispose closes its sessions and the socket", async () => {
    const env = setup();
    const { id, socket } = await openSession(env);
    socket.sent = [];
    env.backend.dispose();
    expect(socket.sent).toEqual([{ type: "close", sessionId: id }]);
    expect(socket.closed).toBe(true);
    await expect(env.backend.open({ cols: 80, rows: 24 })).rejects.toThrow(/closed/);
  });
});

describe("listRelayHosts", () => {
  const host = { hostId: "h1", name: "Sunil's Mac", platform: "darwin", connectedAt: "2026-12-30T10:00:00.000Z" };
  const envelope = (result: unknown) => ({ success: true, statusCode: 200, message: "OK", result });

  it("asks with the bearer token and unwraps the envelope", async () => {
    const fetchImpl = vi.fn(async () => Response.json(envelope({ hosts: [host, { bogus: true }] })));
    const hosts = await listRelayHosts({
      apiUrl: "https://api.test/",
      getToken: async () => "tok",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(hosts).toEqual([host]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.test/terminal/hosts");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
  });

  it("is empty when signed out or the API has no relay", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 404 }));
    expect(await listRelayHosts({ apiUrl: "https://api.test", getToken: async () => null, fetchImpl })).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await listRelayHosts({ apiUrl: "https://api.test", getToken: async () => "t", fetchImpl })).toEqual([]);
  });

  it("throws on a server error", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 500 }));
    await expect(listRelayHosts({ apiUrl: "https://api.test", getToken: async () => "t", fetchImpl })).rejects.toThrow(
      /500/,
    );
  });
});

describe("protocol", () => {
  it("turns the API address into the relay's socket address", () => {
    expect(relaySocketUrl("https://api.octonote.ai")).toBe("wss://api.octonote.ai/terminal/ws");
    expect(relaySocketUrl("http://192.168.1.5:4000/")).toBe("ws://192.168.1.5:4000/terminal/ws");
  });

  it("ignores malformed frames", () => {
    expect(parseHostFrame("not json")).toBeNull();
    expect(parseHostFrame(JSON.stringify({ type: "output", data: "x" }))).toBeNull();
    expect(parseHostFrame(JSON.stringify({ type: "whatever", sessionId: "s" }))).toBeNull();
    expect(parseHostFrame(new ArrayBuffer(2))).toBeNull();
    expect(parseHostFrame(JSON.stringify({ type: "exit", sessionId: "s" }))).toEqual({
      type: "exit",
      sessionId: "s",
      code: -1,
    });
  });
});
