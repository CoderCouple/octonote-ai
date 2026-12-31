/**
 * The terminal relay (WebSocket /terminal/ws) on a real in-process HTTP
 * server with real `ws` clients: a host signs in with a CLI token and says
 * hello, a browser signs in with a Supabase session and attaches, and frames
 * are routed by session id. Covers refusals (support, clipper and bad tokens,
 * someone else's computer, a foreign Origin), routing both ways, the caps,
 * host disconnects and the change-log entry.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { and, eq } from "drizzle-orm";
import { TerminalController } from "../../src/api/v1/controller/terminal.controller";
import { ChangeEventsService } from "../../src/common/change-events.service";
import { WorkspaceMembersRepository } from "../../src/db/repository/workspace-members.repository";
import { changeEvents } from "../../src/db/schema";
import { TERMINAL_CLOSE, TERMINAL_MAX_FRAME_BYTES, TERMINAL_MAX_SESSIONS_PER_HOST } from "../../src/service/terminal/terminal-protocol";
import { TerminalRelayService, TERMINAL_WS_PATH } from "../../src/service/terminal/terminal-relay.service";
import { createHarness, statusOf, type Harness } from "./harness";

const ORIGIN = "http://localhost:3000";

/** Supabase stand-in: "web:<uuid>" is a signed-in session for that user, "web-exp:<uuid>" one that ends in 200 ms. */
const fakeSupabase = {
  auth: {
    getClaims: async (token: string) => {
      const [kind, sub] = token.split(":");
      if (kind === "web") return { data: { claims: { sub, role: "authenticated", email: `${sub}@x.test`, exp: Math.floor(Date.now() / 1000) + 3600 } }, error: null };
      if (kind === "web-exp") return { data: { claims: { sub, role: "authenticated", exp: (Date.now() + 200) / 1000 } }, error: null };
      return { data: null, error: new Error("bad jwt") };
    },
  },
};

const uuidOf = (userId: string) => userId.slice("usr_".length);

class Client {
  readonly ws: WebSocket;
  private readonly inbox: any[] = [];
  private waiters: ((m: any) => void)[] = [];
  closed: Promise<{ code: number; reason: string }>;

  constructor(url: string, origin?: string) {
    this.ws = new WebSocket(url, origin ? { origin } : {});
    this.ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      const waiter = this.waiters.shift();
      if (waiter) waiter(msg);
      else this.inbox.push(msg);
    });
    this.closed = new Promise((resolve) => this.ws.on("close", (code, reason) => resolve({ code, reason: reason.toString() })));
  }

  async ready() {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      this.ws.once("open", () => resolve());
      this.ws.once("error", reject);
    });
  }

  send(frame: unknown) {
    this.ws.send(typeof frame === "string" ? frame : JSON.stringify(frame));
  }

  next(timeoutMs = 2000): Promise<any> {
    const queued = this.inbox.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no message")), timeoutMs);
      this.waiters.push((m) => {
        clearTimeout(timer);
        resolve(m);
      });
    });
  }

  /** Resolves when nothing arrives for a short while. */
  async quiet(ms = 150) {
    await new Promise((r) => setTimeout(r, ms));
    expect(this.inbox).toEqual([]);
  }
}

let h: Harness;
let server: Server;
let relay: TerminalRelayService;
let url: string;
let alice: Awaited<ReturnType<Harness["signIn"]>>;
let bob: Awaited<ReturnType<Harness["signIn"]>>;
let aliceCli: string;
let bobCli: string;
const clients: Client[] = [];

function relayWith(options: ConstructorParameters<typeof TerminalRelayService>[5] = {}) {
  return new TerminalRelayService(
    fakeSupabase as never,
    h.cliTokens,
    new WorkspaceMembersRepository(h.db),
    new ChangeEventsService(h.db, null, h.live),
    null,
    { allowedOrigins: [ORIGIN], ...options },
  );
}

async function start(options: ConstructorParameters<typeof TerminalRelayService>[5] = {}) {
  relay?.close();
  server?.close();
  relay = relayWith(options);
  server = createServer((_req, res) => res.writeHead(404).end());
  relay.attachTo(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}${TERMINAL_WS_PATH}`;
}

async function connect(origin?: string) {
  const c = new Client(url, origin);
  clients.push(c);
  await c.ready();
  return c;
}

/** A computer running `octonote connect`, signed in and said hello. */
async function host(token: string, hostId = "mac-1", name = "Alice's Mac", runId?: string) {
  const c = await connect();
  c.send({ type: "auth", token });
  c.send({ type: "hello", hostId, name, platform: "darwin", ...(runId ? { runId } : {}) });
  await waitFor(() => relay.listHosts(userOfToken(token)).some((x) => x.hostId === hostId));
  return c;
}

/** A signed-in browser tab attached to one of its person's computers. */
async function browser(userId: string, hostId = "mac-1") {
  const c = await connect(ORIGIN);
  c.send({ type: "auth", token: `web:${uuidOf(userId)}` });
  c.send({ type: "attach", hostId });
  const attached = await c.next();
  expect(attached).toMatchObject({ type: "attached", hostId });
  return c;
}

const tokenUsers = new Map<string, string>();
const userOfToken = (token: string) => tokenUsers.get(token)!;

async function waitFor(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const open = (sessionId: string, extra: Record<string, unknown> = {}) => ({ type: "open", sessionId, cols: 80, rows: 24, ...extra });

beforeEach(async () => {
  h = await createHarness();
  alice = await h.signIn("alice@example.com");
  bob = await h.signIn("bob@example.com");
  aliceCli = (await h.cliTokens.create(alice.id, { name: "CLI · mac" })).plaintext;
  bobCli = (await h.cliTokens.create(bob.id, { name: "CLI · pc" })).plaintext;
  tokenUsers.set(aliceCli, alice.id);
  tokenUsers.set(bobCli, bob.id);
  await start();
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.ws.terminate();
  relay.close();
  await new Promise((r) => server.close(() => r(undefined)));
});

describe("signing in", () => {
  it("refuses anything but an auth frame first", async () => {
    const c = await connect();
    c.send({ type: "hello", hostId: "mac-1", name: "x", platform: "darwin" });
    expect(await c.next()).toMatchObject({ type: "error" });
    expect((await c.closed).code).toBe(TERMINAL_CLOSE.unauthorized);
  });

  it("refuses support-session, clipper and unknown tokens", async () => {
    const clipper = (await h.cliTokens.create(alice.id, { name: "Clipper", scope: "clipper" })).plaintext;
    for (const token of ["ons_staff_looking_around", clipper, "ont_not_a_real_token", "garbage"]) {
      const c = await connect();
      c.send({ type: "auth", token });
      expect(await c.next()).toMatchObject({ type: "error" });
      expect((await c.closed).code).toBe(TERMINAL_CLOSE.unauthorized);
    }
    expect(relay.listHosts(alice.id)).toEqual([]);
  });

  it("closes a connection that never signs in", async () => {
    await start({ authTimeoutMs: 100 });
    const c = await connect();
    expect((await c.closed).code).toBe(TERMINAL_CLOSE.unauthorized);
  });

  it("refuses a browser page from another site at the upgrade", async () => {
    const c = new Client(url, "https://evil.example");
    clients.push(c);
    await expect(c.ready()).rejects.toThrow(/403/);
  });

  it("keeps roles apart: a session can't host and a CLI token can't attach", async () => {
    const web = await connect(ORIGIN);
    web.send({ type: "auth", token: `web:${uuidOf(alice.id)}` });
    web.send({ type: "hello", hostId: "mac-1", name: "x", platform: "darwin" });
    expect(await web.next()).toMatchObject({ type: "error" });
    expect(relay.listHosts(alice.id)).toEqual([]);

    await host(aliceCli);
    const cli = await connect();
    cli.send({ type: "auth", token: aliceCli });
    cli.send({ type: "attach", hostId: "mac-1" });
    expect(await cli.next()).toMatchObject({ type: "error" });
  });

  it("closes a browser when its session expires", async () => {
    const c = await connect(ORIGIN);
    c.send({ type: "auth", token: `web-exp:${uuidOf(alice.id)}` });
    expect((await c.closed).code).toBe(TERMINAL_CLOSE.expired);
  });

  it("keeps a browser and its terminals open when it signs in again before expiry", async () => {
    const hostC = await host(aliceCli);
    const c = await connect(ORIGIN);
    c.send({ type: "auth", token: `web-exp:${uuidOf(alice.id)}` });
    c.send({ type: "attach", hostId: "mac-1" });
    expect(await c.next()).toMatchObject({ type: "attached" });
    c.send(open("s1"));
    await hostC.next();
    // What the web does on Supabase's TOKEN_REFRESHED.
    c.send({ type: "auth", token: `web:${uuidOf(alice.id)}` });
    await new Promise((r) => setTimeout(r, 400));
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
    await hostC.quiet(0);
    hostC.send({ type: "output", sessionId: "s1", data: "still here" });
    expect(await c.next()).toEqual({ type: "output", sessionId: "s1", data: "still here" });
  });

  it("refuses a fresh token for someone else", async () => {
    const hostC = await host(aliceCli);
    const b = await browser(alice.id);
    b.send(open("s1"));
    await hostC.next();
    b.send({ type: "auth", token: `web:${uuidOf(bob.id)}` });
    expect(await b.next()).toMatchObject({ type: "error", message: "That token is for someone else." });
    expect((await b.closed).code).toBe(TERMINAL_CLOSE.unauthorized);
    expect(await hostC.next()).toEqual({ type: "close", sessionId: "s1" });
  });

  it("closes a host whose CLI token is revoked", async () => {
    await start({ heartbeatMs: 50, recheckMs: 0 });
    const c = await host(aliceCli);
    const [row] = await h.cliTokens.list(alice.id);
    await h.cliTokens.revoke(row!.id, alice.id);
    expect((await c.closed).code).toBe(TERMINAL_CLOSE.expired);
    // The client can see the close before the relay's own close handler runs.
    await vi.waitFor(() => expect(relay.listHosts(alice.id)).toEqual([]));
  });
});

describe("hosts", () => {
  it("lists only the signed-in person's computers", async () => {
    await host(aliceCli, "mac-1", "Alice's Mac");
    await host(bobCli, "pc-1", "Bob's PC");
    const controller = new TerminalController(relay);
    const res = controller.hosts({ user: { id: alice.id }, headers: {} } as never);
    const [token] = await h.cliTokens.list(alice.id);
    expect(res.hosts).toEqual([
      {
        hostId: "mac-1",
        name: "Alice's Mac",
        platform: "darwin",
        connectedAt: expect.any(String),
        tokenId: token!.id,
        tokenName: "CLI · mac",
        tokenCreatedAt: expect.any(String),
      },
    ]);
    expect(controller.hosts({ user: { id: bob.id }, headers: {} } as never).hosts.map((x) => x.hostId)).toEqual(["pc-1"]);
  });

  it("hides computers from support access", async () => {
    await host(aliceCli);
    const controller = new TerminalController(relay);
    const call = async () => controller.hosts({ user: { id: alice.id, supportSessionId: "sup_1" }, headers: {} } as never);
    expect(await statusOf(call())).toBe(403);
  });

  it("keys computers by person: the same host id from two people never collides", async () => {
    await host(aliceCli, "same-id");
    await host(bobCli, "same-id");
    expect(relay.listHosts(alice.id)).toHaveLength(1);
    expect(relay.listHosts(bob.id)).toHaveLength(1);
  });

  it("replaces the older connection when the same computer reconnects", async () => {
    const first = await host(aliceCli);
    const b = await browser(alice.id);
    b.send(open("s1"));
    await first.next();
    await host(aliceCli);
    expect((await first.closed).code).toBe(TERMINAL_CLOSE.replaced);
    expect(await b.next()).toEqual({ type: "exit", sessionId: "s1", code: -1 });
    expect(relay.listHosts(alice.id)).toHaveLength(1);
  });

  it("two live connections for one computer don't take turns: the older one is told it was replaced", async () => {
    const first = await host(aliceCli);
    const second = await host(aliceCli);
    expect((await first.closed).code).toBe(TERMINAL_CLOSE.replaced);
    await new Promise((r) => setTimeout(r, 100));
    expect(second.ws.readyState).toBe(WebSocket.OPEN);
    expect(relay.stats()).toMatchObject({ hosts: 1, connections: 1 });
  });

  it("refuses another token's hello for a connected computer id", async () => {
    const real = await host(aliceCli);
    const leaked = (await h.cliTokens.create(alice.id, { name: "CLI · elsewhere" })).plaintext;
    const attacker = await connect();
    attacker.send({ type: "auth", token: leaked });
    attacker.send({ type: "hello", hostId: "mac-1", name: "Alice's Mac", platform: "darwin" });
    expect(await attacker.next()).toMatchObject({ type: "error", message: "That computer id is already connected." });
    expect((await attacker.closed).code).toBe(TERMINAL_CLOSE.hostIdInUse);
    expect(real.ws.readyState).toBe(WebSocket.OPEN);
    // The browser still reaches the real computer.
    const b = await browser(alice.id);
    b.send(open("s1"));
    expect(await real.next()).toMatchObject({ type: "open", sessionId: "s1" });
  });

  it("the same run reconnecting replaces its connection; another run with the same token is refused", async () => {
    const first = await host(aliceCli, "mac-1", "Alice's Mac", "run-a");
    const again = await host(aliceCli, "mac-1", "Alice's Mac", "run-a");
    expect((await first.closed).code).toBe(TERMINAL_CLOSE.replaced);
    // Someone who read the token from a terminal's environment, with its own run.
    const impostor = await connect();
    impostor.send({ type: "auth", token: aliceCli });
    impostor.send({ type: "hello", hostId: "mac-1", name: "Alice's Mac", platform: "darwin", runId: "run-evil" });
    expect(await impostor.next()).toMatchObject({ type: "error", message: "That computer id is already connected." });
    expect((await impostor.closed).code).toBe(TERMINAL_CLOSE.hostIdInUse);
    // Leaving runId out doesn't get around it either.
    const legacy = await connect();
    legacy.send({ type: "auth", token: aliceCli });
    legacy.send({ type: "hello", hostId: "mac-1", name: "Alice's Mac", platform: "darwin" });
    expect((await legacy.closed).code).toBe(TERMINAL_CLOSE.hostIdInUse);
    expect(again.ws.readyState).toBe(WebSocket.OPEN);
    const b = await browser(alice.id);
    b.send(open("s1"));
    expect(await again.next()).toMatchObject({ type: "open", sessionId: "s1" });
  });

  it("browsers are picked up only by the same run; a new run makes them attach again", async () => {
    const first = await host(aliceCli, "mac-1", "Alice's Mac", "run-a");
    const b = await browser(alice.id);
    first.ws.close();
    expect(await b.next()).toMatchObject({ type: "error" });
    const other = await host(aliceCli, "mac-1", "Alice's Mac", "run-b");
    expect(await b.next()).toMatchObject({ type: "error", message: "Alice's Mac was connected again. Open a new terminal to use it." });
    b.send(open("s1"));
    expect(await b.next()).toMatchObject({ type: "error", sessionId: "s1", message: "Attach to a computer first." });
    // Attaching on purpose works.
    b.send({ type: "attach", hostId: "mac-1" });
    expect(await b.next()).toMatchObject({ type: "attached", hostId: "mac-1" });
    b.send(open("s2"));
    expect(await other.next()).toMatchObject({ type: "open", sessionId: "s2" });
  });

  it("lets a new token take a computer id whose connected token was revoked", async () => {
    const old = await host(aliceCli);
    const [row] = await h.cliTokens.list(alice.id);
    await h.cliTokens.revoke(row!.id, alice.id);
    const fresh = (await h.cliTokens.create(alice.id, { name: "CLI · mac again" })).plaintext;
    tokenUsers.set(fresh, alice.id);
    await host(fresh);
    expect((await old.closed).code).toBe(TERMINAL_CLOSE.expired);
    expect(relay.listHosts(alice.id).map((x) => x.tokenName)).toEqual(["CLI · mac again"]);
  });
});

describe("attaching", () => {
  it("refuses someone else's computer", async () => {
    await host(bobCli, "pc-1");
    const c = await connect(ORIGIN);
    c.send({ type: "auth", token: `web:${uuidOf(alice.id)}` });
    c.send({ type: "attach", hostId: "pc-1" });
    expect(await c.next()).toMatchObject({ type: "error" });
    c.send(open("s1"));
    expect(await c.next()).toMatchObject({ type: "error", sessionId: "s1" });
  });

  it("records terminal.attach in the change log, without content", async () => {
    await host(aliceCli);
    const b = await browser(alice.id);
    b.send(open("s1"));
    const query = () =>
      h.db
        .select()
        .from(changeEvents)
        .where(and(eq(changeEvents.action, "terminal.attach"), eq(changeEvents.userId, alice.id)));
    let rows = await query();
    for (let i = 0; rows.length === 0 && i < 100; i++) {
      await new Promise((r) => setTimeout(r, 20));
      rows = await query();
    }
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ workspaceId: alice.workspaceId, entityType: "terminal_host", entityId: "mac-1" });
    expect(rows[0]!.after).toEqual({ name: "Alice's Mac", platform: "darwin" });
  });
});

describe("routing", () => {
  it("routes open/input/resize/close to the host and opened/output/exit back", async () => {
    const hostC = await host(aliceCli);
    const b = await browser(alice.id);
    b.send(open("s1", { cwd: "/code", command: "claude", project: { id: "ntb_1", name: "Plan" }, extra: "dropped" }));
    expect(await hostC.next()).toEqual({
      type: "open",
      sessionId: "s1",
      cols: 80,
      rows: 24,
      cwd: "/code",
      command: "claude",
      project: { id: "ntb_1", name: "Plan" },
    });
    hostC.send({ type: "opened", sessionId: "s1" });
    expect(await b.next()).toEqual({ type: "opened", sessionId: "s1" });
    b.send({ type: "input", sessionId: "s1", data: "ls\r" });
    expect(await hostC.next()).toEqual({ type: "input", sessionId: "s1", data: "ls\r" });
    hostC.send({ type: "output", sessionId: "s1", data: "README.md\r\n" });
    expect(await b.next()).toEqual({ type: "output", sessionId: "s1", data: "README.md\r\n" });
    b.send({ type: "resize", sessionId: "s1", cols: 120, rows: 40 });
    expect(await hostC.next()).toEqual({ type: "resize", sessionId: "s1", cols: 120, rows: 40 });
    hostC.send({ type: "exit", sessionId: "s1", code: 0 });
    expect(await b.next()).toEqual({ type: "exit", sessionId: "s1", code: 0 });
    expect(relay.stats().sessions).toBe(0);

    b.send(open("s2"));
    await hostC.next();
    b.send({ type: "close", sessionId: "s2" });
    expect(await hostC.next()).toEqual({ type: "close", sessionId: "s2" });
    expect(relay.stats().sessions).toBe(0);
  });

  it("sends a host's output only to the browser that opened the session", async () => {
    const hostC = await host(aliceCli);
    const b1 = await browser(alice.id);
    const b2 = await browser(alice.id);
    b1.send(open("s1"));
    await hostC.next();
    hostC.send({ type: "output", sessionId: "s1", data: "secret" });
    expect(await b1.next()).toMatchObject({ data: "secret" });
    await b2.quiet();
    // Another tab can't type into it either.
    b2.send({ type: "input", sessionId: "s1", data: "rm -rf ~\r" });
    expect(await b2.next()).toMatchObject({ type: "error", sessionId: "s1" });
    await hostC.quiet();
  });

  it("drops frames a host sends for sessions it doesn't have", async () => {
    const hostA = await host(aliceCli);
    const hostB = await host(bobCli, "pc-1");
    const b = await browser(alice.id);
    b.send(open("s1"));
    await hostA.next();
    hostB.send({ type: "output", sessionId: "s1", data: "spoofed" });
    await b.quiet();
  });

  it("closes a browser's sessions on the host when the browser goes away", async () => {
    const hostC = await host(aliceCli);
    const b = await browser(alice.id);
    b.send(open("s1"));
    await hostC.next();
    b.ws.close();
    expect(await hostC.next()).toEqual({ type: "close", sessionId: "s1" });
    expect(relay.stats().sessions).toBe(0);
  });

  it("tells browsers when the host disconnects", async () => {
    const hostC = await host(aliceCli);
    const b = await browser(alice.id);
    b.send(open("s1"));
    await hostC.next();
    hostC.ws.close();
    expect(await b.next()).toEqual({ type: "exit", sessionId: "s1", code: -1 });
    expect(await b.next()).toMatchObject({ type: "error" });
    expect(relay.listHosts(alice.id)).toEqual([]);
    b.send(open("s2"));
    expect(await b.next()).toMatchObject({ type: "error", sessionId: "s2", message: "Attach to a computer first." });
  });

  it("picks the computer up again on the same browser socket when it reconnects", async () => {
    const first = await host(aliceCli);
    const b = await browser(alice.id);
    b.send(open("s1"));
    await first.next();
    first.ws.close();
    expect(await b.next()).toEqual({ type: "exit", sessionId: "s1", code: -1 });
    expect(await b.next()).toMatchObject({ type: "error" });
    expect(relay.stats().sessions).toBe(0);

    const again = await host(aliceCli);
    expect(await b.next()).toMatchObject({ type: "attached", hostId: "mac-1" });
    // No new attach: the same socket opens a terminal on it.
    b.send(open("s2"));
    expect(await again.next()).toMatchObject({ type: "open", sessionId: "s2" });
    again.send({ type: "output", sessionId: "s2", data: "back" });
    expect(await b.next()).toEqual({ type: "output", sessionId: "s2", data: "back" });
  });
});

describe("caps", () => {
  it(`allows at most ${TERMINAL_MAX_SESSIONS_PER_HOST} sessions per host`, async () => {
    const hostC = await host(aliceCli);
    const b = await browser(alice.id);
    for (let i = 0; i < TERMINAL_MAX_SESSIONS_PER_HOST; i++) {
      b.send(open(`s${i}`));
      expect(await hostC.next()).toMatchObject({ type: "open", sessionId: `s${i}` });
    }
    b.send(open("one-too-many"));
    expect(await b.next()).toMatchObject({ type: "error", sessionId: "one-too-many" });
    await hostC.quiet();
    // A session that fails to start frees its slot.
    hostC.send({ type: "error", sessionId: "s0", message: "spawn failed" });
    expect(await b.next()).toMatchObject({ type: "error", sessionId: "s0" });
    b.send(open("s-new"));
    expect(await hostC.next()).toMatchObject({ type: "open", sessionId: "s-new" });
  });

  it("refuses a session id already in use", async () => {
    const hostC = await host(aliceCli);
    const b = await browser(alice.id);
    b.send(open("s1"));
    await hostC.next();
    b.send(open("s1"));
    expect(await b.next()).toMatchObject({ type: "error", sessionId: "s1" });
  });

  it("closes the socket on a frame over 64 KB", async () => {
    const hostC = await host(aliceCli);
    const b = await browser(alice.id);
    b.send(open("s1"));
    await hostC.next();
    b.send({ type: "input", sessionId: "s1", data: "x".repeat(TERMINAL_MAX_FRAME_BYTES) });
    expect((await b.closed).code).toBe(1009);
    expect(await hostC.next()).toEqual({ type: "close", sessionId: "s1" });
  });

  it("drops a connection that stops answering pings", async () => {
    await start({ heartbeatMs: 50 });
    const c = await host(aliceCli);
    // Stop reading, so the client never sees the pings and never answers.
    c.ws.pause();
    await waitFor(() => relay.listHosts(alice.id).length === 0 && relay.stats().connections === 0);
  });

  it("stops reading a host while its browser doesn't read, and loses nothing", async () => {
    const hostC = await host(aliceCli);
    const b = await browser(alice.id);
    b.send(open("s1"));
    await hostC.next();
    b.ws.pause(); // a tab that never reads
    const chunk = "x".repeat(60_000);
    const frames = 400; // ~24 MB, far past what the relay may hold for one socket
    for (let i = 0; i < frames; i++) hostC.send({ type: "output", sessionId: "s1", data: chunk });
    await waitFor(() => relay.stats().paused === 1, 5000);
    expect(b.ws.readyState).toBe(WebSocket.OPEN);
    b.ws.resume();
    for (let i = 0; i < frames; i++) expect((await b.next(5000)).data).toHaveLength(chunk.length);
    expect(relay.stats().paused).toBe(0);
    hostC.send({ type: "exit", sessionId: "s1", code: 0 });
    expect(await b.next()).toEqual({ type: "exit", sessionId: "s1", code: 0 });
  }, 20_000);

  it("answers malformed frames with an error and keeps the connection", async () => {
    const hostC = await host(aliceCli);
    hostC.send("not json");
    expect(await hostC.next()).toMatchObject({ type: "error" });
    hostC.send({ type: "output", sessionId: "../bad id" });
    expect(await hostC.next()).toMatchObject({ type: "error" });
    expect(hostC.ws.readyState).toBe(WebSocket.OPEN);
  });
});
