import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { hostId } from "./config.js";
import type { Pty, PtyModule, PtySpawnOptions } from "./pty.js";
import {
  chunks,
  commandLine,
  MAX_SESSIONS,
  relayUrl,
  sessionEnv,
  TerminalHost,
  type HostEvent,
} from "./terminal-host.js";

/** A pty that records what it's told and lets the test speak for the program. */
class FakePty implements Pty {
  pid = 1;
  written: string[] = [];
  size: [number, number];
  killed = false;
  paused = false;
  private data?: (d: string) => void;
  private exit?: (e: { exitCode: number }) => void;
  constructor(
    readonly file: string,
    readonly args: string[],
    readonly options: PtySpawnOptions,
  ) {
    this.size = [options.cols, options.rows];
  }
  onData(cb: (d: string) => void) {
    this.data = cb;
    return { dispose() {} };
  }
  onExit(cb: (e: { exitCode: number }) => void) {
    this.exit = cb;
    return { dispose() {} };
  }
  write(d: string) {
    this.written.push(d);
  }
  resize(cols: number, rows: number) {
    this.size = [cols, rows];
  }
  kill() {
    this.killed = true;
    queueMicrotask(() => this.exit?.({ exitCode: 129 }));
  }
  pause() {
    this.paused = true;
  }
  resume() {
    this.paused = false;
  }
  say(d: string) {
    this.data?.(d);
  }
  end(code: number) {
    this.exit?.({ exitCode: code });
  }
}

/** A relay that accepts one host at a time and records its frames. */
class FakeRelay {
  readonly wss: WebSocketServer;
  frames: Record<string, unknown>[] = [];
  socket: WebSocket | null = null;
  connections = 0;
  constructor() {
    this.wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    this.wss.on("connection", (ws) => {
      this.connections++;
      this.socket = ws;
      ws.on("message", (raw) => this.frames.push(JSON.parse(String(raw))));
    });
  }
  get url() {
    const addr = this.wss.address();
    return `ws://127.0.0.1:${typeof addr === "object" ? addr.port : 0}/terminal/ws`;
  }
  send(frame: unknown) {
    this.socket!.send(JSON.stringify(frame));
  }
  of(type: string) {
    return this.frames.filter((f) => f.type === type);
  }
  close() {
    for (const c of this.wss.clients) c.terminate();
    return new Promise((r) => this.wss.close(r));
  }
}

let relay: FakeRelay;
let ptys: FakePty[];
let events: HostEvent[];
let host: TerminalHost | null;
let dir: string;

const fakePty: PtyModule = {
  spawn(file, args, options) {
    const p = new FakePty(file, args, options);
    ptys.push(p);
    return p;
  },
};

const TOKEN = `ont_${"t".repeat(43)}`;

function start(extra: Partial<ConstructorParameters<typeof TerminalHost>[0]> = {}) {
  host = new TerminalHost({
    url: relay.url,
    token: TOKEN,
    apiUrl: "https://api.test",
    hostId: "hst_test-host-1",
    name: "laptop",
    platform: "darwin",
    dir,
    pty: fakePty,
    shell: "/bin/zsh",
    baseEnv: { PATH: "/usr/bin", HOME: "/home/me", OCTONOTE_PROJECT: "ntb_stale", CLAUDECODE: "1" },
    onEvent: (e) => events.push(e),
    backoff: { initialMs: 20, maxMs: 40 },
    ...extra,
  });
  return host.run();
}

beforeEach(async () => {
  relay = new FakeRelay();
  await new Promise((r) => relay.wss.once("listening", r));
  ptys = [];
  events = [];
  host = null;
  dir = realpathSync(mkdtempSync(join(tmpdir(), "octonote-connect-")));
});

afterEach(async () => {
  host?.stop();
  await relay.close();
});

const connected = () => vi.waitFor(() => expect(relay.of("hello")).toHaveLength(1));

describe("terminal host", () => {
  it("signs in with its token first, then says hello", async () => {
    void start();
    await connected();
    expect(relay.frames.slice(0, 2)).toEqual([
      { type: "auth", token: TOKEN },
      { type: "hello", hostId: "hst_test-host-1", name: "laptop", platform: "darwin", runId: expect.stringMatching(/^[A-Za-z0-9_-]{24}$/) },
    ]);
  });

  it("opens a session with the agent, folder, size and environment asked for", async () => {
    void start();
    await connected();
    relay.send({
      type: "open",
      sessionId: "s1",
      cols: 120,
      rows: 40,
      cwd: dir,
      command: "claude",
      project: { id: "ntb_abc", name: "Work" },
    });
    await vi.waitFor(() => expect(relay.of("opened")).toEqual([{ type: "opened", sessionId: "s1" }]));
    const [p] = ptys;
    expect(p!.file).toBe("/bin/zsh");
    expect(p!.args).toEqual(["-l", "-i", "-c", "exec claude"]);
    expect(p!.options.cwd).toBe(dir);
    expect(p!.size).toEqual([120, 40]);
    expect(p!.options.env).toMatchObject({
      PATH: "/usr/bin",
      OCTONOTE_TOKEN: TOKEN,
      OCTONOTE_API_URL: "https://api.test",
      OCTONOTE_PROJECT: "ntb_abc",
      OCTONOTE_AGENT: "claude-code",
      TERM: "xterm-256color",
    });
    expect(p!.options.env.CLAUDECODE).toBeUndefined();

    relay.send({ type: "input", sessionId: "s1", data: "ls\r" });
    relay.send({ type: "resize", sessionId: "s1", cols: 90, rows: 30 });
    await vi.waitFor(() => expect(p!.written).toEqual(["ls\r"]));
    await vi.waitFor(() => expect(p!.size).toEqual([90, 30]));

    p!.say("hello\r\n");
    await vi.waitFor(() =>
      expect(relay.of("output")).toEqual([{ type: "output", sessionId: "s1", data: "hello\r\n" }]),
    );
    p!.end(0);
    await vi.waitFor(() => expect(relay.of("exit")).toEqual([{ type: "exit", sessionId: "s1", code: 0 }]));
    expect(host!.sessionCount).toBe(0);
  });

  it("a plain terminal runs the shell in --dir, without agent or project", async () => {
    void start();
    await connected();
    relay.send({ type: "open", sessionId: "s1", cols: 80, rows: 24, cwd: null, command: null, project: null });
    await vi.waitFor(() => expect(ptys).toHaveLength(1));
    expect(ptys[0]!.args).toEqual(["-l"]);
    expect(ptys[0]!.options.cwd).toBe(dir);
    expect(ptys[0]!.options.env.OCTONOTE_AGENT).toBeUndefined();
    expect(ptys[0]!.options.env.OCTONOTE_PROJECT).toBeUndefined();
  });

  it("refuses unknown commands, missing folders, duplicate ids and a ninth session", async () => {
    void start();
    await connected();
    relay.send({ type: "open", sessionId: "bad", cols: 80, rows: 24, command: "rm -rf /" });
    relay.send({ type: "open", sessionId: "nodir", cols: 80, rows: 24, cwd: join(dir, "missing") });
    await vi.waitFor(() => expect(relay.of("error")).toHaveLength(2));
    expect(relay.of("error").map((f) => f.sessionId)).toEqual(["bad", "nodir"]);
    expect(ptys).toHaveLength(0);

    for (let i = 0; i < MAX_SESSIONS; i++) relay.send({ type: "open", sessionId: `s${i}`, cols: 80, rows: 24 });
    await vi.waitFor(() => expect(relay.of("opened")).toHaveLength(MAX_SESSIONS));
    relay.send({ type: "open", sessionId: "s0", cols: 80, rows: 24 });
    relay.send({ type: "open", sessionId: "s9", cols: 80, rows: 24 });
    await vi.waitFor(() => expect(relay.of("error")).toHaveLength(4));
    expect(relay.of("error").slice(2).map((f) => f.sessionId)).toEqual(["s0", "s9"]);
    expect(ptys).toHaveLength(MAX_SESSIONS);
  });

  it("close kills the terminal and reports its exit", async () => {
    void start();
    await connected();
    relay.send({ type: "open", sessionId: "s1", cols: 80, rows: 24 });
    await vi.waitFor(() => expect(ptys).toHaveLength(1));
    relay.send({ type: "close", sessionId: "s1" });
    await vi.waitFor(() => expect(relay.of("exit")).toEqual([{ type: "exit", sessionId: "s1", code: 129 }]));
    expect(ptys[0]!.killed).toBe(true);
  });

  it("a drop ends its sessions (the relay forgets them) and reconnects with none", async () => {
    void start({ backoff: { initialMs: 100, maxMs: 100 } });
    await connected();
    for (let i = 0; i < MAX_SESSIONS; i++) relay.send({ type: "open", sessionId: `s${i}`, cols: 80, rows: 24 });
    await vi.waitFor(() => expect(relay.of("opened")).toHaveLength(MAX_SESSIONS));
    // What the real relay does on a drop: forget every session of this host.
    relay.socket!.terminate();
    await vi.waitFor(() => expect(events.some((e) => e.event === "disconnected")).toBe(true));
    expect(events.find((e) => e.event === "disconnected")).toMatchObject({ endedSessions: MAX_SESSIONS });
    expect(ptys.every((p) => p.killed)).toBe(true);
    expect(host!.sessionCount).toBe(0);
    relay.frames = [];
    ptys[0]!.say("while away"); // late output from a dying terminal goes nowhere
    await vi.waitFor(() => expect(relay.connections).toBe(2));
    await vi.waitFor(() => expect(relay.frames.map((f) => f.type)).toEqual(["auth", "hello"]));
    // The old sessions don't count against the limit: a fresh open works.
    relay.send({ type: "open", sessionId: "new", cols: 80, rows: 24 });
    await vi.waitFor(() => expect(relay.of("opened")).toEqual([{ type: "opened", sessionId: "new" }]));
    expect(relay.of("output")).toEqual([]);
    expect(relay.of("exit")).toEqual([]);
  });

  it("stops with HOST_REPLACED when another connect on this computer takes over", async () => {
    const running = start({ backoff: { initialMs: 10, maxMs: 10 } });
    await connected();
    relay.send({ type: "open", sessionId: "s1", cols: 80, rows: 24 });
    await vi.waitFor(() => expect(ptys).toHaveLength(1));
    relay.socket!.close(4409, "replaced");
    await expect(running).rejects.toMatchObject({ code: "HOST_REPLACED" });
    expect(ptys[0]!.killed).toBe(true);
    expect(events.at(-1)).toEqual({ event: "stopped", reason: "replaced" });
    await new Promise((r) => setTimeout(r, 50));
    expect(relay.connections).toBe(1); // never retried
  });

  it("stops with RELAY_PROTOCOL instead of retrying a protocol refusal", async () => {
    relay.wss.removeAllListeners("connection");
    relay.wss.on("connection", (ws) => {
      relay.connections++;
      ws.close(4400, "protocol");
    });
    await expect(start({ backoff: { initialMs: 10, maxMs: 10 } })).rejects.toMatchObject({
      code: "RELAY_PROTOCOL",
    });
    expect(relay.connections).toBe(1);
  });

  it("says why when the relay turns it away for too many connections, and retries", async () => {
    relay.wss.removeAllListeners("connection");
    relay.wss.on("connection", (ws) => {
      relay.connections++;
      if (relay.connections === 1) ws.close(4429, "too many");
      else relay.socket = ws;
    });
    void start({ backoff: { initialMs: 10, maxMs: 10 } });
    await vi.waitFor(() => expect(relay.connections).toBe(2));
    expect(events.find((e) => e.event === "disconnected")).toMatchObject({
      code: 4429,
      reason: expect.stringContaining("too many"),
    });
  });

  it("stop() kills every terminal and resolves run()", async () => {
    const running = start();
    await connected();
    relay.send({ type: "open", sessionId: "a", cols: 80, rows: 24 });
    relay.send({ type: "open", sessionId: "b", cols: 80, rows: 24 });
    await vi.waitFor(() => expect(ptys).toHaveLength(2));
    host!.stop("signal");
    await expect(running).resolves.toBeUndefined();
    expect(ptys.every((p) => p.killed)).toBe(true);
    expect(events.at(-1)).toEqual({ event: "stopped", reason: "signal" });
  });

  it("stops with UNAUTHORIZED when the relay refuses a revoked token", async () => {
    relay.wss.removeAllListeners("connection");
    relay.wss.on("connection", (ws) => ws.close(4401, "unauthorized"));
    const running = start({ checkAuth: async () => false });
    await expect(running).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("keeps retrying when the token is still good", async () => {
    let n = 0;
    relay.wss.removeAllListeners("connection");
    relay.wss.on("connection", (ws) => (n++ < 2 ? ws.close(4401) : (relay.socket = ws)));
    void start({ checkAuth: async () => true });
    await vi.waitFor(() => expect(relay.socket).not.toBeNull());
    expect(n).toBe(3);
  });
});

describe("terminal host helpers", () => {
  it("relay address follows the API's", () => {
    expect(relayUrl("https://api.octonote.ai/")).toBe("wss://api.octonote.ai/terminal/ws");
    expect(relayUrl("http://127.0.0.1:4000")).toBe("ws://127.0.0.1:4000/terminal/ws");
  });

  it("output is cut into frame-sized pieces without splitting an emoji", () => {
    const text = `${"a".repeat(9)}😀b`;
    const parts = chunks(text, 10);
    expect(parts.join("")).toBe(text);
    expect(parts[0]).toBe("a".repeat(9));
    expect(chunks("x".repeat(25), 10).map((p) => p.length)).toEqual([10, 10, 5]);
  });

  it("windows runs agents through cmd", () => {
    expect(commandLine("codex", { platform: "win32", env: {} })).toEqual({
      file: "cmd.exe",
      args: ["/d", "/c", "codex"],
    });
  });

  it("environment drops a parent agent's markers", () => {
    const env = sessionEnv(
      { GEMINI_CLI: "1", OCTONOTE_AGENT: "x", HOME: "/h" },
      { token: "ont_x", apiUrl: "https://a", projectId: null, command: "gemini" },
    );
    expect(env.GEMINI_CLI).toBeUndefined();
    expect(env.OCTONOTE_AGENT).toBe("gemini-cli");
    expect(env.HOME).toBe("/h");
  });

  it("host id is made once and kept", async () => {
    const cfg = mkdtempSync(join(tmpdir(), "octonote-cfg-"));
    process.env.OCTONOTE_CONFIG_DIR = cfg;
    const first = await hostId();
    expect(first).toMatch(/^hst_/);
    expect(await hostId()).toBe(first);
    expect(readFileSync(join(cfg, "host-id"), "utf8").trim()).toBe(first);
    delete process.env.OCTONOTE_CONFIG_DIR;
  });
});
