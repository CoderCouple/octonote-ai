/**
 * Live updates and safe saves: every content change bumps an item's
 * revision, a save made on an older revision is refused (so an open editor
 * can't silently overwrite what the CLI or an agent wrote), and GET /live
 * tells only people who can view an item that it changed.
 */
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it } from "vitest";
import type { LiveEvent } from "@octonote/shared";
import { LiveController, parseLiveItems } from "../../src/api/v1/controller/live.controller";
import { withRequestOrigin } from "../../src/common/request-origin";
import { createHarness, statusOf, type Harness } from "./harness";

let h: Harness;
let alice: Awaited<ReturnType<Harness["signIn"]>>;
let bob: Awaited<ReturnType<Harness["signIn"]>>;

beforeEach(async () => {
  h = await createHarness();
  alice = await h.signIn("alice@example.com");
  bob = await h.signIn("bob@example.com");
});

const doc = (text: string) => ({ blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text, styles: {} }] }] });
const canvasDoc = (n: number) => ({ version: 1, items: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, type: "shape", x: i * 10, y: 0, w: 10, h: 10 })) });

async function errorOf(p: Promise<unknown>): Promise<{ code?: string; extra?: Record<string, unknown> }> {
  try {
    await p;
  } catch (err) {
    return err as { code?: string; extra?: Record<string, unknown> };
  }
  throw new Error("expected the call to fail");
}

describe("revisions and stale saves", () => {
  it("bumps a note's revision on content saves only", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Plan" }, alice.id);
    expect(note.revision).toBe(1);
    const saved = await h.pages.update(note.id, { document: doc("one"), contentMd: "one" }, alice.id);
    expect(saved.revision).toBe(2);
    const renamed = await h.pages.update(note.id, { title: "Plan v2" }, alice.id);
    expect(renamed.revision).toBe(2);
  });

  it("refuses a note save made on an older revision, with the current one", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Plan" }, alice.id);
    // The editor opened revision 1; meanwhile the CLI replaced the content.
    await h.noteMarkdown.replace(note.id, "From the agent.", undefined, alice.id);
    const err = await errorOf(h.pages.update(note.id, { document: doc("from the editor"), baseRevision: 1 }, alice.id));
    expect(err.code).toBe("STALE_REVISION");
    expect(err.extra).toEqual({ revision: 2 });
    // The agent's text is still there.
    expect((await h.noteMarkdown.read(note.id, alice.id)).markdown).toContain("From the agent.");
    // Saving on the current revision works.
    const ok = await h.pages.update(note.id, { document: doc("merged"), baseRevision: 2 }, alice.id);
    expect(ok.revision).toBe(3);
  });

  it("lets a rename through whatever revision it was made on", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Plan" }, alice.id);
    await h.pages.update(note.id, { document: doc("x") }, alice.id);
    const renamed = await h.pages.update(note.id, { title: "New name", baseRevision: 1 }, alice.id);
    expect(renamed.title).toBe("New name");
  });

  it("only one of two saves on the same revision wins", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Race" }, alice.id);
    const results = await Promise.allSettled([
      h.pages.update(note.id, { document: doc("a"), baseRevision: 1 }, alice.id),
      h.pages.update(note.id, { document: doc("b"), baseRevision: 1 }, alice.id),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect((failed.reason as { code: string }).code).toBe("STALE_REVISION");
  });

  it("keeps saves without a base revision working (older clients)", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Old app" }, alice.id);
    await h.pages.update(note.id, { document: doc("one") }, alice.id);
    const again = await h.pages.update(note.id, { document: doc("two") }, alice.id);
    expect(again.revision).toBe(3);
  });

  it("checks markdown replaces from the CLI against their base revision", async () => {
    const note = await h.noteMarkdown.create(alice.workspaceId, { title: "Pulled", markdown: "First." }, alice.id);
    const pulledAt = note.revision;
    await h.pages.update(note.id, { document: doc("edited in the app"), contentMd: "edited in the app" }, alice.id);
    const err = await errorOf(h.noteMarkdown.replace(note.id, "Pushed.", undefined, alice.id, pulledAt));
    expect(err.code).toBe("STALE_REVISION");
    const fresh = await h.pages.getOne(note.id, alice.id);
    const pushed = await h.noteMarkdown.replace(note.id, "Pushed.", undefined, alice.id, fresh.page.revision);
    expect(pushed.contentMd).toBe("Pushed.");
  });

  it("does the same for canvases and decks", async () => {
    const canvas = await h.canvases.create(alice.workspaceId, { title: "Board" }, alice.id);
    expect(canvas.revision).toBe(1);
    await h.canvases.update(canvas.id, { document: canvasDoc(1), baseRevision: 1 }, alice.id);
    expect((await errorOf(h.canvases.update(canvas.id, { document: canvasDoc(2), baseRevision: 1 }, alice.id))).code).toBe("STALE_REVISION");
    expect((await h.canvases.update(canvas.id, { title: "Renamed" }, alice.id)).revision).toBe(2);

    const deck = await h.decks.create(alice.workspaceId, { title: "Talk" }, alice.id);
    const first = await h.decks.update(deck.id, { document: deck.document, baseRevision: deck.revision }, alice.id);
    expect(first.revision).toBe(deck.revision + 1);
    expect((await errorOf(h.decks.update(deck.id, { document: deck.document, baseRevision: deck.revision }, alice.id))).code).toBe("STALE_REVISION");
  });

  it("still refuses people who can't edit, before looking at revisions", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Private" }, alice.id);
    expect(await statusOf(h.pages.update(note.id, { document: doc("x"), baseRevision: 99 }, bob.id))).toBe(404);
  });
});

/** A fake Fastify reply that collects what the live stream writes. */
function fakeReply() {
  const raw = new PassThrough() as PassThrough & { writeHead: (status: number, headers: Record<string, string>) => void; writableEnded: boolean };
  const out = { status: 0, headers: {} as Record<string, string>, chunks: [] as string[] };
  raw.writeHead = (status, headers) => {
    out.status = status;
    out.headers = headers;
  };
  raw.on("data", (c: Buffer) => out.chunks.push(c.toString()));
  const reply = { hijack: () => undefined, getHeaders: () => ({}), raw };
  const events = () =>
    out.chunks
      .join("")
      .split("\n\n")
      .filter((l) => l.startsWith("data: "))
      .map((l) => JSON.parse(l.slice(6)) as LiveEvent);
  return { reply, raw, out, events, close: () => raw.emit("close") };
}

const tick = () => new Promise((r) => setTimeout(r, 20));

describe("GET /live", () => {
  const controller = () => new LiveController(h.live, h.permissions, h.usersRepo);

  it("streams changes to followed items, with who made them and from where", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Plan" }, alice.id);
    const s = fakeReply();
    await controller().follow(note.id, { user: { id: alice.id } as never, headers: {} }, s.reply as never);
    expect(s.out.status).toBe(200);
    expect(s.out.headers["content-type"]).toContain("text/event-stream");
    expect(s.events()[0]).toEqual({ type: "ready", items: [note.id] });

    await withRequestOrigin({ via: "cli", agent: "claude-code", session: null }, () =>
      h.noteMarkdown.replace(note.id, "From Claude.", undefined, alice.id),
    );
    await tick();
    const change = s.events()[1];
    expect(change).toMatchObject({
      type: "change",
      kind: "page",
      id: note.id,
      action: "page.update",
      revision: 2,
      origin: { userId: alice.id, via: "cli", agent: "claude-code", session: null },
    });
    expect(change && "fields" in change ? change.fields : []).toContain("document");
    // Never content.
    expect(JSON.stringify(change)).not.toContain("From Claude");
    s.close();
    expect(h.live.listenerCount()).toBe(0);
  });

  it("echoes the saving tab's session, so it can skip its own change", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Plan" }, alice.id);
    const s = fakeReply();
    await controller().follow(note.id, { user: { id: alice.id } as never, headers: {} }, s.reply as never);
    await withRequestOrigin({ via: "web", agent: null, session: "tab-1" }, () => h.pages.update(note.id, { document: doc("x"), baseRevision: 1 }, alice.id));
    await tick();
    expect(s.events()[1]).toMatchObject({ type: "change", revision: 2, origin: { via: "web", session: "tab-1" } });
    s.close();
  });

  it("reports renames with no revision", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Plan" }, alice.id);
    const s = fakeReply();
    await controller().follow(note.id, { user: { id: alice.id } as never, headers: {} }, s.reply as never);
    await h.pages.update(note.id, { title: "Renamed" }, alice.id);
    await tick();
    expect(s.events()[1]).toMatchObject({ type: "change", revision: null, fields: ["title"] });
    s.close();
  });

  it("never follows items the caller can't view, signed in or not", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Private" }, alice.id);
    for (const user of [{ id: bob.id }, undefined]) {
      const s = fakeReply();
      await controller().follow(note.id, { user: user as never, headers: {} }, s.reply as never);
      expect(s.events()[0]).toEqual({ type: "ready", items: [] });
      await h.pages.update(note.id, { document: doc("secret") }, alice.id);
      await tick();
      expect(s.events()).toHaveLength(1);
      s.close();
    }
  });

  it("follows shared items, and stops when the share is taken away", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Shared" }, alice.id);
    const { share } = await h.shares.add({ resourceKind: "page", resourceId: note.id, email: bob.email, role: "viewer" }, alice);
    const s = fakeReply();
    await controller().follow(note.id, { user: { id: bob.id } as never, headers: {} }, s.reply as never);
    expect(s.events()[0]).toEqual({ type: "ready", items: [note.id] });
    await h.pages.update(note.id, { document: doc("one") }, alice.id);
    await tick();
    expect(s.events()).toHaveLength(2);

    await h.shares.revoke(share.id, alice.id);
    await h.pages.update(note.id, { document: doc("two") }, alice.id);
    await tick();
    expect(s.events().filter((e) => e.type === "change")).toHaveLength(1);
    s.close();
  });

  it("ignores changes to items it doesn't follow", async () => {
    const a = await h.pages.create(alice.workspaceId, { title: "A" }, alice.id);
    const b = await h.pages.create(alice.workspaceId, { title: "B" }, alice.id);
    const s = fakeReply();
    await controller().follow(a.id, { user: { id: alice.id } as never, headers: {} }, s.reply as never);
    await h.pages.update(b.id, { document: doc("x") }, alice.id);
    await tick();
    expect(s.events()).toHaveLength(1);
    s.close();
  });

  it("checks the ids it is asked to follow", () => {
    expect(() => parseLiveItems(undefined)).toThrow();
    expect(() => parseLiveItems("stk_00000000-0000-0000-0000-000000000000")).toThrow();
    expect(() => parseLiveItems(Array.from({ length: 51 }, (_, i) => `pag_00000000-0000-0000-0000-${String(i).padStart(12, "0")}`).join(","))).toThrow();
    const id = "pag_00000000-0000-0000-0000-000000000001";
    expect(parseLiveItems(`${id},${id}`)).toEqual([{ id, kind: "page" }]);
  });
});

describe("RequestOriginInterceptor", () => {
  it("keeps the request's origin through the handler's awaits", async () => {
    const { RequestOriginInterceptor, requestOrigin } = await import("../../src/common/request-origin");
    const { defer, firstValueFrom } = await import("rxjs");
    const ctx = {
      getType: () => "http",
      switchToHttp: () => ({
        getRequest: () => ({ url: "/pages/x", user: { cliTokenId: "tok" }, headers: { "x-octonote-agent": "codex", "x-octonote-session": "tab-9" } }),
      }),
    };
    // Like Nest: the handler runs when the interceptor subscribes.
    const next = { handle: () => defer(async () => { await tick(); return requestOrigin(); }) };
    const seen = await firstValueFrom(new RequestOriginInterceptor().intercept(ctx as never, next as never));
    expect(seen).toEqual({ via: "cli", agent: "codex", session: "tab-9" });
    // Outside a request: the default.
    expect(requestOrigin()).toEqual({ via: "web", agent: null, session: null });
  });

  it("calls MCP requests mcp and ignores agent names from the web", async () => {
    const { originOf } = await import("../../src/common/request-origin");
    expect(originOf({ url: "/mcp", user: {}, headers: {} }).via).toBe("mcp");
    expect(originOf({ url: "/pages/x", user: {}, headers: { "x-octonote-agent": "claude-code" } }).agent).toBeNull();
    expect(originOf({ url: "/pages/x", user: {}, headers: { "x-octonote-session": "<script>" } }).session).toBeNull();
  });
});
