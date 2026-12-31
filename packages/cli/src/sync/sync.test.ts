/**
 * `octonote sync` against a fake Octonote: a real local HTTP server holding a
 * project in memory (revisions, 409 STALE_REVISION, folders, stacks), so the
 * CLI's own HTTP client and file handling run exactly as they would.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildProgram } from "../index.js";
import { classify, NameSpace, onlineName, sanitizeName } from "./names.js";

const WS = "wsp_1";
const uuid = (n: number) => `0b6f1c8e-2d4a-4b6e-9f00-${String(n).padStart(12, "0")}`;
const NTB = `ntb_${uuid(1)}`;

interface Doc {
  id: string;
  title: string;
  folderId: string | null;
  revision: number;
  updatedAt: string;
  /** Note markdown, or canvas / deck document. */
  content: unknown;
  stackId?: string;
}
interface Fake {
  folders: { id: string; projectId: string; parentId: string | null; name: string; position: number }[];
  notes: Map<string, Doc>;
  canvases: Map<string, Doc>;
  decks: Map<string, Doc>;
  stacks: Map<string, { id: string; name: string; folderId: string | null; updatedAt: string; noteId: string; canvasId: string }>;
  calls: { method: string; path: string; body: any }[];
  next: number;
  /** Runs before each call is answered: a reply of its own, "drop" (the connection is cut), or nothing (answered as usual). */
  hook?: (method: string, path: string, body: any) => { status: number; body: unknown } | "drop" | void;
}

let fake: Fake;
let server: Server;
let dir: string;
let out: string;
let clock = 0;
const now = () => new Date(Date.UTC(2026, 11, 30, 0, 0, clock++)).toISOString();
const newId = (prefix: string) => `${prefix}_${uuid(100 + fake.next++)}`;

const ok = (result: unknown) => ({ status: 200, body: { success: true, statusCode: 200, message: "", result } });
const fail = (status: number, message: string, errorCode: string, extra?: unknown) => ({
  status,
  body: { success: false, statusCode: status, message, errorCode, result: null, ...(extra ? { extra } : {}) },
});

const summary = (d: Doc) => ({ id: d.id, title: d.title, projectId: NTB, folderId: d.folderId, updatedAt: d.updatedAt });
const full = (d: Doc) => ({ ...summary(d), revision: d.revision, document: d.content });

/** A content save, like the API's: revision +1, refused when baseRevision is stale. */
function save(d: Doc, content: unknown, base: number | undefined) {
  if (base !== undefined && base !== d.revision)
    return fail(409, `This item changed since you opened it (now at revision ${d.revision}).`, "STALE_REVISION", { revision: d.revision });
  d.content = content;
  d.revision++;
  d.updatedAt = now();
  return null;
}

function route(method: string, path: string, body: any): { status: number; body: unknown } {
  const m = (re: RegExp) => path.match(re);
  let g: RegExpMatchArray | null;
  if (method === "GET" && path === "/me")
    return ok({ user: { id: "usr_me", name: "Me", email: "me@example.com" }, memberships: [{ membership: { role: "OWNER" }, workspace: { id: WS, name: "Mine", slug: "mine" } }] });
  if (method === "GET" && path === `/projects/${NTB}`)
    return ok({
      project: { id: NTB, name: "Research", workspaceId: WS },
      notes: [...fake.notes.values()].filter((n) => !n.stackId).map(summary),
      canvases: [...fake.canvases.values()].filter((n) => !n.stackId).map(summary),
      decks: [...fake.decks.values()].map(summary),
      stacks: [...fake.stacks.values()].map((s) => ({ id: s.id, name: s.name, projectId: NTB, folderId: s.folderId, updatedAt: s.updatedAt })),
      folders: fake.folders,
    });
  if (method === "GET" && path === `/workspaces/${WS}/projects`) return ok([{ id: NTB, name: "Research" }]);
  if ((g = m(/^\/pages\/(pag_[\w-]+)\/markdown$/))) {
    const d = fake.notes.get(g[1]!);
    if (!d) return fail(404, "Not found", "NOT_FOUND");
    if (method === "GET") return ok({ id: d.id, title: d.title, markdown: d.content, updatedAt: d.updatedAt, revision: d.revision });
    const err = save(d, body.markdown, body.baseRevision);
    return err ?? ok(full(d));
  }
  for (const [prefix, kind, store] of [
    ["pages", "pag", fake.notes],
    ["canvases", "cnv", fake.canvases],
    ["decks", "dck", fake.decks],
  ] as const) {
    if ((g = m(new RegExp(`^/${prefix}/(${kind}_[\\w-]+)(/move)?$`)))) {
      const d = store.get(g[1]!);
      if (!d) return fail(404, "Not found", "NOT_FOUND");
      if (method === "GET") return ok(full(d));
      if (method === "POST" && g[2]) {
        d.folderId = body.folderId ?? null;
        d.updatedAt = now();
        return ok(full(d));
      }
      if (method === "PATCH") {
        if (body.document !== undefined) {
          const err = save(d, body.document, body.baseRevision);
          if (err) return err;
        }
        if (body.title) {
          d.title = body.title;
          d.updatedAt = now();
        }
        return ok(full(d));
      }
    }
    if (method === "POST" && path === `/workspaces/${WS}/${prefix}`) {
      const d: Doc = {
        id: newId(kind),
        title: body.title,
        folderId: body.folderId ?? null,
        revision: 1,
        updatedAt: now(),
        content: kind === "pag" ? (body.markdown ?? "") : kind === "cnv" ? { version: 1, items: [] } : body.document,
      };
      store.set(d.id, d);
      return ok(full(d));
    }
  }
  if ((g = m(/^\/stacks\/(stk_[\w-]+)(\/move)?$/))) {
    const s = fake.stacks.get(g[1]!);
    if (!s) return fail(404, "Not found", "NOT_FOUND");
    if (method === "GET") return ok({ ...s, projectId: NTB });
    if (method === "PATCH") {
      s.name = body.name ?? s.name;
      return ok({ ...s, projectId: NTB });
    }
    if (method === "POST") {
      s.folderId = body.folderId ?? null;
      return ok({ ...s, projectId: NTB });
    }
  }
  if (method === "POST" && path === `/workspaces/${WS}/stacks`) {
    const s = { id: newId("stk"), name: body.name, folderId: body.folderId ?? null, updatedAt: now(), noteId: newId("pag"), canvasId: newId("cnv") };
    fake.stacks.set(s.id, s);
    fake.notes.set(s.noteId, { id: s.noteId, title: s.name, folderId: null, revision: 1, updatedAt: now(), content: "", stackId: s.id });
    fake.canvases.set(s.canvasId, { id: s.canvasId, title: s.name, folderId: null, revision: 1, updatedAt: now(), content: { version: 1, items: [] }, stackId: s.id });
    return ok({ ...s, projectId: NTB });
  }
  if (method === "POST" && path === `/projects/${NTB}/folders`) {
    const f = { id: newId("fld"), projectId: NTB, parentId: body.parentId ?? null, name: body.name, position: fake.folders.length };
    fake.folders.push(f);
    return ok(f);
  }
  return fail(404, `No route ${method} ${path}`, "NOT_FOUND");
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : undefined;
      const path = new URL(req.url ?? "/", "http://x").pathname;
      fake.calls.push({ method: req.method ?? "GET", path, body });
      const hooked = fake.hook?.(req.method ?? "GET", path, body);
      if (hooked === "drop") {
        req.socket.destroy();
        return;
      }
      const r = hooked ?? route(req.method ?? "GET", path, body);
      res.writeHead(r.status, { "content-type": "application/json" });
      res.end(JSON.stringify(r.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const FLD = `fld_${uuid(2)}`;
const NOTE = `pag_${uuid(3)}`;
const NOTE2 = `pag_${uuid(4)}`;
const CANVAS = `cnv_${uuid(5)}`;
const DECK = `dck_${uuid(6)}`;
const STACK = `stk_${uuid(7)}`;
const SNOTE = `pag_${uuid(8)}`;
const SCANVAS = `cnv_${uuid(9)}`;

beforeEach(() => {
  const cfg = mkdtempSync(join(tmpdir(), "octonote-sync-cfg-"));
  dir = join(mkdtempSync(join(tmpdir(), "octonote-sync-")), "Research");
  process.env.OCTONOTE_CONFIG_DIR = cfg;
  process.env.OCTONOTE_TOKEN = "tok";
  process.env.OCTONOTE_WORKSPACE = WS;
  process.env.OCTONOTE_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.OCTONOTE_WEB_URL = "https://app.test";
  const t = now();
  const doc = (id: string, title: string, content: unknown, folderId: string | null = null, stackId?: string): Doc => ({ id, title, folderId, revision: 1, updatedAt: t, content, ...(stackId ? { stackId } : {}) });
  fake = {
    folders: [{ id: FLD, projectId: NTB, parentId: null, name: "Q1: plans", position: 0 }],
    notes: new Map([
      [NOTE, doc(NOTE, "Plan", "# Plan\n\nShip it.\n")],
      [NOTE2, doc(NOTE2, "Plan", "Another plan.\n", FLD)],
      [SNOTE, doc(SNOTE, "Auth flow", "Login steps.\n", null, STACK)],
    ]),
    canvases: new Map([
      [CANVAS, doc(CANVAS, "A/B test", { version: 1, items: [{ id: "a", type: "shape", x: 0, y: 0, w: 10, h: 10 }] }, FLD)],
      [SCANVAS, doc(SCANVAS, "Auth flow", { version: 1, items: [] }, null, STACK)],
    ]),
    decks: new Map([[DECK, doc(DECK, "Talk", { version: 2, slides: [{ notes: "hi" }] })]]),
    stacks: new Map([[STACK, { id: STACK, name: "Auth flow", folderId: null, updatedAt: t, noteId: SNOTE, canvasId: SCANVAS }]]),
    calls: [],
    next: 0,
  };
  out = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    out += String(chunk);
    return true;
  });
  process.exitCode = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

const sync = async (...args: string[]) => {
  out = "";
  fake.calls = [];
  await buildProgram().parseAsync(["node", "octonote", "--json", "sync", "Research", dir, "--no-git", ...args]);
  return JSON.parse(out);
};
const file = (rel: string) => readFileSync(join(dir, rel), "utf8");
const put = (rel: string, text: string) => {
  mkdirSync(join(dir, rel, ".."), { recursive: true });
  writeFileSync(join(dir, rel), text);
};
/** Edits a note's markdown online, as the web app would. */
const editOnline = (id: string, markdown: string) => {
  const d = fake.notes.get(id)!;
  d.content = markdown;
  d.revision++;
  d.updatedAt = now();
};

describe("file names", () => {
  it("makes titles safe and unique, case-insensitively", () => {
    expect(sanitizeName("A/B: test?")).toBe("A-B- test-");
    expect(sanitizeName("  .hidden.  ")).toBe("hidden");
    expect(sanitizeName("CON")).toBe("CON_");
    expect(sanitizeName("")).toBe("Untitled");
    const ns = new NameSpace(["Plan.md"]);
    expect(ns.claim("plan", ".md")).toBe("plan (2).md");
    expect(ns.claim("Plan", ".md")).toBe("Plan (3).md");
    expect(classify("x.canvas.json")).toEqual({ kind: "canvas", base: "x" });
    expect(classify("x.deck.json")?.kind).toBe("deck");
    expect(classify("x.json")).toBeNull();
    expect(onlineName("Plan.canvas.json")).toBe("Plan (online).canvas.json");
  });
});

describe("octonote sync", () => {
  it("pulls the project into a folder that mirrors it", async () => {
    const r = await sync();
    expect(r.ok).toBe(true);
    expect(r.project).toMatchObject({ id: NTB, name: "Research", url: `https://app.test/project/${NTB}` });
    expect(file("Plan.md")).toContain(`octonote: "${NOTE}"`);
    expect(file("Plan.md")).toContain(`revision: "1"`);
    expect(file("Plan.md")).toMatch(/Ship it\.\n$/);
    // Folder names and titles that aren't valid file names are changed for the files only.
    expect(file("Q1- plans/Plan.md")).toContain("Another plan.");
    expect(JSON.parse(file("Q1- plans/A-B test.canvas.json"))).toEqual(fake.canvases.get(CANVAS)!.content);
    expect(JSON.parse(file("Talk.deck.json"))).toEqual({ version: 2, slides: [{ notes: "hi" }] });
    expect(JSON.parse(file("Auth flow/.stack"))).toEqual({ octonote: STACK });
    expect(file("Auth flow/note.md")).toContain("Login steps.");
    expect(JSON.parse(file("Auth flow/canvas.canvas.json"))).toEqual({ version: 1, items: [] });
    expect(file("README.md")).toMatch(/octonote sync/);
    const state = JSON.parse(file(".octonote/state.json"));
    expect(state.items[NOTE]).toMatchObject({ kind: "note", path: "Plan.md", revision: 1 });
    expect(state.folders[FLD]).toBe("Q1- plans");
    expect(r.pulled.map((p: { path: string }) => p.path)).toEqual(expect.arrayContaining(["Plan.md", "Q1- plans/Plan.md", "Talk.deck.json", "Auth flow"]));

    // Nothing changed: nothing written or pushed, and unchanged items aren't even fetched.
    const again = await sync();
    expect([again.pulled, again.pushed, again.created, again.renamed, again.conflicts].flat()).toEqual([]);
    expect(fake.calls.some((c) => c.path === `/pages/${NOTE}/markdown`)).toBe(false);
    expect(fake.calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("dedupes titles in the same folder", async () => {
    fake.notes.get(NOTE2)!.folderId = null;
    await sync();
    expect(file("Plan.md")).toContain("Ship it.");
    expect(file("Plan (2).md")).toContain("Another plan.");
    // Stable: the second sync keeps the same names.
    const r = await sync();
    expect(r.renamed).toEqual([]);
  });

  it("pushes local edits with the revision they were made on", async () => {
    await sync();
    put("Plan.md", file("Plan.md").replace("Ship it.", "Ship it today."));
    const canvas = JSON.parse(file("Q1- plans/A-B test.canvas.json"));
    canvas.items.push({ id: "b", type: "sticky", x: 5, y: 5, w: 5, h: 5 });
    put("Q1- plans/A-B test.canvas.json", JSON.stringify(canvas));
    const r = await sync();
    expect(r.pushed.map((p: { id: string }) => p.id).sort()).toEqual([CANVAS, NOTE].sort());
    const push = fake.calls.find((c) => c.method === "PUT" && c.path === `/pages/${NOTE}/markdown`)!;
    expect(push.body).toEqual({ markdown: "# Plan\n\nShip it today.\n", baseRevision: 1 });
    expect(fake.calls.find((c) => c.method === "PATCH" && c.path === `/canvases/${CANVAS}`)!.body.baseRevision).toBe(1);
    expect(fake.canvases.get(CANVAS)!.content).toEqual(canvas);
    // The file is at the new revision, so the next edit pushes on it.
    expect(file("Plan.md")).toContain(`revision: "2"`);
    expect((await sync()).pushed).toEqual([]);
  });

  it("pulls online changes whose revision moved", async () => {
    await sync();
    editOnline(NOTE, "# Plan\n\nShip it tomorrow.\n");
    fake.notes.get(SNOTE)!.content = "Login steps, with 2FA.\n";
    fake.notes.get(SNOTE)!.revision++;
    const r = await sync();
    expect(r.pulled.map((p: { id: string }) => p.id).sort()).toEqual([NOTE, SNOTE].sort());
    expect(file("Plan.md")).toContain("Ship it tomorrow.");
    expect(file("Plan.md")).toContain(`revision: "2"`);
    expect(file("Auth flow/note.md")).toContain("with 2FA");
  });

  it("keeps both when a file changed in both places, and pushes once the online copy is deleted", async () => {
    await sync();
    editOnline(NOTE, "# Plan\n\nOnline words.\n");
    put("Plan.md", file("Plan.md").replace("Ship it.", "Local words."));
    const r = await sync();
    expect(r.ok).toBe(false);
    expect(process.exitCode).toBe(1);
    expect(r.conflicts).toEqual([{ kind: "note", id: NOTE, title: "Plan", path: "Plan.md", onlinePath: "Plan (online).md" }]);
    expect(file("Plan.md")).toContain("Local words.");
    expect(file("Plan (online).md")).toContain("Online words.");
    // The online copy never claims to be the note itself.
    expect(file("Plan (online).md")).not.toContain("octonote:");
    expect(fake.notes.get(NOTE)!.content).toContain("Online words.");

    // Still waiting while the copy is there, and the copy is never made a new note.
    const waiting = await sync();
    expect(waiting.conflicts).toHaveLength(1);
    expect(waiting.created).toEqual([]);

    rmSync(join(dir, "Plan (online).md"));
    const merged = await sync();
    expect(merged.ok).toBe(true);
    expect(merged.pushed.map((p: { id: string }) => p.id)).toEqual([NOTE]);
    expect(fake.calls.find((c) => c.method === "PUT")!.body.baseRevision).toBe(2);
    expect(fake.notes.get(NOTE)!.content).toContain("Local words.");
  });

  it("turns a 409 STALE_REVISION on push into a conflict, never overwriting", async () => {
    await sync();
    // Changed online without the list noticing (a race): only the push finds out.
    const d = fake.canvases.get(CANVAS)!;
    const updatedAt = d.updatedAt;
    d.content = { version: 1, items: [] };
    d.revision++;
    d.updatedAt = updatedAt;
    put("Q1- plans/A-B test.canvas.json", JSON.stringify({ version: 1, items: [{ id: "z", type: "text", x: 0, y: 0, w: 1, h: 1 }] }));
    const r = await sync();
    expect(r.conflicts.map((c: { onlinePath: string }) => c.onlinePath)).toEqual(["Q1- plans/A-B test (online).canvas.json"]);
    expect(d.content).toEqual({ version: 1, items: [] });
    expect(JSON.parse(file("Q1- plans/A-B test (online).canvas.json"))).toEqual({ version: 1, items: [] });
  });

  it("follows renames both ways", async () => {
    await sync();
    // Online: the file is renamed.
    fake.notes.get(NOTE)!.title = "Roadmap";
    fake.notes.get(NOTE)!.updatedAt = now();
    fake.stacks.get(STACK)!.name = "Sign-in flow";
    let r = await sync();
    expect(r.renamed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: NOTE, from: "Plan.md", path: "Roadmap.md", online: true }),
        expect.objectContaining({ id: STACK, from: "Auth flow", path: "Sign-in flow", online: true }),
      ]),
    );
    expect(existsSync(join(dir, "Plan.md"))).toBe(false);
    expect(file("Roadmap.md")).toContain("Ship it.");
    expect(file("Sign-in flow/note.md")).toContain("Login steps.");

    // Here: the note is renamed and moved into the folder, the canvas renamed.
    renameSync(join(dir, "Roadmap.md"), join(dir, "Q1- plans", "Roadmap 2027.md"));
    renameSync(join(dir, "Q1- plans", "A-B test.canvas.json"), join(dir, "Q1- plans", "Experiment.canvas.json"));
    r = await sync();
    expect(r.renamed.map((x: { id: string; online: boolean }) => [x.id, x.online])).toEqual(
      expect.arrayContaining([
        [NOTE, false],
        [CANVAS, false],
      ]),
    );
    expect(fake.notes.get(NOTE)).toMatchObject({ title: "Roadmap 2027", folderId: FLD });
    expect(fake.canvases.get(CANVAS)!.title).toBe("Experiment");
    expect(r.created).toEqual([]);
    expect(r.pushed).toEqual([]);
    // Settled: the next sync changes nothing.
    r = await sync();
    expect([r.renamed, r.created, r.pulled, r.pushed].flat()).toEqual([]);
  });

  it("makes new local files, folders and stacks into items where they are", async () => {
    await sync();
    put("Q1- plans/Ideas.md", "# Ideas\n\n- one\n");
    put("Drafts/Sketch.canvas.json", JSON.stringify({ version: 1, items: [] }));
    put("Billing/.stack", "");
    put("Billing/note.md", "How billing works.\n");
    put("Broken.canvas.json", "{ not json");
    const r = await sync();
    const made = Object.fromEntries(r.created.map((c: { kind: string; title: string; id: string }) => [`${c.kind}:${c.title}`, c.id]));
    expect(Object.keys(made).sort()).toEqual(["canvas:Sketch", "folder:Drafts", "note:Ideas", "stack:Billing"]);
    // Made empty, then filled on the revision it was made at.
    expect(fake.calls.find((c) => c.method === "POST" && c.path === `/workspaces/${WS}/pages`)!.body).toEqual({ title: "Ideas", projectId: NTB, folderId: FLD });
    expect(fake.calls.find((c) => c.method === "PUT" && c.path === `/pages/${made["note:Ideas"]}/markdown`)!.body).toEqual({ markdown: "# Ideas\n\n- one\n", baseRevision: 1 });
    expect(fake.notes.get(made["note:Ideas"])!.content).toBe("# Ideas\n\n- one\n");
    const drafts = fake.folders.find((f) => f.name === "Drafts")!;
    expect(fake.canvases.get(made["canvas:Sketch"])!.folderId).toBe(drafts.id);
    expect(file("Q1- plans/Ideas.md")).toContain(`octonote: "${made["note:Ideas"]}"`);
    const stack = fake.stacks.get(made["stack:Billing"])!;
    expect(fake.notes.get(stack.noteId)!.content).toBe("How billing works.\n");
    expect(JSON.parse(file("Billing/.stack"))).toEqual({ octonote: stack.id });
    expect(existsSync(join(dir, "Billing/canvas.canvas.json"))).toBe(true);
    expect(r.errors).toEqual([expect.objectContaining({ path: "Broken.canvas.json", code: "INVALID_CANVAS" })]);

    // Next time they're just items: nothing made twice.
    rmSync(join(dir, "Broken.canvas.json"));
    const again = await sync();
    expect(again.created).toEqual([]);
    expect(again.ok).toBe(true);
  });

  it("reports deletions instead of passing them on", async () => {
    await sync();
    rmSync(join(dir, "Talk.deck.json"));
    fake.notes.delete(NOTE2);
    const r = await sync();
    expect(r.deletedLocally).toEqual([expect.objectContaining({ id: DECK, path: "Talk.deck.json" })]);
    expect(r.removedOnline).toEqual([expect.objectContaining({ id: NOTE2, path: "Q1- plans/Plan.md" })]);
    expect(fake.decks.has(DECK)).toBe(true);
    expect(file("Q1- plans/Plan.md")).toContain("Another plan.");
    expect(fake.calls.some((c) => c.method === "DELETE")).toBe(false);
    // The file of an item deleted online is never made a new item.
    expect((await sync()).created).toEqual([]);
  });

  it("refuses a folder synced with another project", async () => {
    put(".octonote/state.json", JSON.stringify({ version: 1, projectId: `ntb_${uuid(99)}`, projectName: "Other", apiUrl: "", lastSyncAt: null, items: {}, stacks: {}, folders: {} }));
    const r = await sync();
    expect(r.error.code).toBe("SYNC_OTHER_PROJECT");
  });

  it("matches files again when the state is lost", async () => {
    await sync();
    rmSync(join(dir, ".octonote"), { recursive: true });
    const r = await sync();
    // Same content as online: matched, not pushed again or copied.
    expect([r.created, r.conflicts, r.errors, r.pushed].flat()).toEqual([]);
    expect(fake.calls.some((c) => c.method !== "GET")).toBe(false);
    expect(JSON.parse(file(".octonote/state.json")).items[CANVAS]).toMatchObject({ path: "Q1- plans/A-B test.canvas.json", revision: 1 });
    expect(existsSync(join(dir, "Plan (2).md"))).toBe(false);
    expect(existsSync(join(dir, "Talk (2).deck.json"))).toBe(false);
  });

  it("--watch pushes local edits soon after they're saved, one JSON line per sync", async () => {
    await sync();
    out = "";
    const running = buildProgram().parseAsync(["node", "octonote", "--json", "-q", "sync", "Research", dir, "--no-git", "--watch"]);
    const until = async (check: () => boolean) => {
      for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 50));
      expect(check()).toBe(true);
    };
    await until(() => out.includes("\n"));
    fake.calls = [];
    put("Plan.md", file("Plan.md").replace("Ship it.", "Watched."));
    await until(() => fake.calls.some((c) => c.method === "PUT"));
    await until(() => out.trim().split("\n").length >= 2);
    process.emit("SIGINT");
    await running;
    const lines = out.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.flatMap((l) => l.pushed.map((p: { id: string }) => p.id))).toEqual([NOTE]);
    expect(fake.notes.get(NOTE)!.content).toContain("Watched.");
  });

  it("commits each sync with --git, naming what changed", async () => {
    process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = "Test";
    process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = "test@example.com";
    // Someone else's files in the repo: never committed by a sync.
    put("secret.env", "TOKEN=1\n");
    out = "";
    await buildProgram().parseAsync(["node", "octonote", "--json", "sync", "Research", dir, "--git"]);
    const r = JSON.parse(out);
    expect(r.git.commit).toMatch(/^[0-9a-f]{40}$/);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
    const msg = git("log", "-1", "--format=%B");
    expect(msg).toMatch(/^octonote sync: pulled “Plan”/);
    expect(msg).toContain("- pulled deck “Talk” (Talk.deck.json)");
    const committed = git("show", "--name-only", "--format=", "HEAD").trim().split("\n");
    expect(committed).toEqual(expect.arrayContaining(["Plan.md", "Talk.deck.json", "Auth flow/note.md", "Auth flow/.stack", "README.md"]));
    expect(committed).not.toContain("secret.env");
    expect(committed.some((f) => f.startsWith(".octonote"))).toBe(false);
    expect(git("status", "--porcelain")).toBe("?? secret.env\n");

    // A rename online commits both halves.
    fake.notes.get(NOTE)!.title = "Roadmap";
    fake.notes.get(NOTE)!.updatedAt = now();
    out = "";
    await buildProgram().parseAsync(["node", "octonote", "--json", "sync", "Research", dir, "--git"]);
    expect(JSON.parse(out).git.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(git("status", "--porcelain")).toBe("?? secret.env\n");
  });
});

describe("octonote sync, when things go wrong", () => {
  const posts = () => fake.calls.filter((c) => c.method === "POST" && /^\/workspaces\//.test(c.path));

  it("never makes an item twice when its content is refused", async () => {
    await sync();
    put("Sketch.canvas.json", JSON.stringify({ version: 1, items: [{ id: "a", type: "shape" }] }));
    put("Quiz.md", "# Quiz\n\n```quiz\n{}\n```\n");
    // The server refuses the content (made, but not filled).
    fake.hook = (method, path) =>
      method === "PATCH" && path.startsWith("/canvases/") ? fail(400, "Canvas item 0 is wrong.", "BAD_REQUEST")
      : method === "PUT" && path.endsWith("/markdown") ? fail(422, "That quiz isn't valid.", "INVALID_BLOCK")
      : undefined;
    const r = await sync();
    expect(r.created.map((c: { kind: string }) => c.kind).sort()).toEqual(["canvas", "note"]);
    expect(r.errors.map((e: { path: string; code: string }) => [e.path, e.code]).sort()).toEqual([
      ["Quiz.md", "INVALID_BLOCK"],
      ["Sketch.canvas.json", "BAD_REQUEST"],
    ]);
    const noteId = r.created.find((c: { kind: string }) => c.kind === "note").id;
    expect(file("Quiz.md")).toContain(`octonote: "${noteId}"`);

    // Next time (and every time after): sent again, never made again.
    const again = await sync();
    expect(posts()).toEqual([]);
    expect(again.created).toEqual([]);
    expect(again.conflicts).toEqual([]);
    expect(again.errors).toHaveLength(2);

    // Once the server takes it, it's saved: still the same items.
    fake.hook = undefined;
    const fixed = await sync();
    expect(posts()).toEqual([]);
    expect(fixed.pushed.map((p: { path: string }) => p.path).sort()).toEqual(["Quiz.md", "Sketch.canvas.json"]);
    expect(fixed.ok).toBe(true);
    expect([...fake.canvases.values()].filter((c) => c.title === "Sketch")).toHaveLength(1);
    expect([...fake.notes.values()].filter((c) => c.title === "Quiz")).toHaveLength(1);
  });

  it("checks canvas items like the server does, before making anything", async () => {
    await sync();
    put("Bad.canvas.json", JSON.stringify({ version: 1, items: [{ x: 1 }] }));
    const r = await sync();
    expect(r.errors).toEqual([expect.objectContaining({ path: "Bad.canvas.json", code: "INVALID_CANVAS" })]);
    expect(posts()).toEqual([]);
  });

  it("remembers what it did when a sync is cut off partway", async () => {
    await sync();
    put("Plan.md", file("Plan.md").replace("Ship it.", "Pushed before the drop."));
    put("New.canvas.json", JSON.stringify({ version: 1, items: [] }));
    put("Zed.deck.json", JSON.stringify({ version: 2, slides: [] }));
    fake.hook = (method, path) => (method === "POST" && path === `/workspaces/${WS}/decks` ? "drop" : undefined);
    const cut = await sync();
    expect(cut.error.code).toBe("NETWORK");
    expect(fake.notes.get(NOTE)!.content).toContain("Pushed before the drop.");

    fake.hook = undefined;
    const r = await sync();
    expect(r.ok).toBe(true);
    expect(r.created.map((c: { path: string }) => c.path)).toEqual(["Zed.deck.json"]);
    expect([r.conflicts, r.pushed, r.pulled].flat()).toEqual([]);
    expect([...fake.canvases.values()].filter((c) => c.title === "New")).toHaveLength(1);
    expect(existsSync(join(dir, "Plan (online).md"))).toBe(false);
  });

  it("never overwrites an edit made while a push was on its way", async () => {
    await sync();
    put("Plan.md", file("Plan.md").replace("Ship it.", "First edit."));
    fake.hook = (method, path) => {
      if (method === "PUT" && path === `/pages/${NOTE}/markdown`) {
        fake.hook = undefined;
        put("Plan.md", file("Plan.md").replace("First edit.", "Second edit."));
      }
    };
    const r = await sync();
    expect(r.pushed.map((p: { id: string }) => p.id)).toEqual([NOTE]);
    expect(file("Plan.md")).toContain("Second edit.");
    // The newer edit goes next time, on the revision the first one made.
    const next = await sync();
    expect(next.pushed.map((p: { id: string }) => p.id)).toEqual([NOTE]);
    expect(fake.calls.find((c) => c.method === "PUT")!.body).toEqual({ markdown: "# Plan\n\nSecond edit.\n", baseRevision: 2 });
  });

  it("keeps both when the file is edited while a pull is on its way", async () => {
    await sync();
    editOnline(NOTE, "# Plan\n\nOnline words.\n");
    fake.hook = (method, path) => {
      if (method === "GET" && path === `/pages/${NOTE}/markdown`) {
        fake.hook = undefined;
        put("Plan.md", file("Plan.md").replace("Ship it.", "Local words."));
      }
    };
    const r = await sync();
    expect(r.pulled.map((p: { id: string }) => p.id)).not.toContain(NOTE);
    expect(r.conflicts.map((c: { onlinePath: string }) => c.onlinePath)).toEqual(["Plan (online).md"]);
    expect(file("Plan.md")).toContain("Local words.");
    expect(file("Plan (online).md")).toContain("Online words.");
  });

  it("refuses a state whose paths lead out of the folder, and never commits the state", async () => {
    await sync();
    expect(file(".octonote/.gitignore")).toBe("*\n");
    const outside = join(dir, "..", "outside.md");
    writeFileSync(outside, "private\n");
    const state = JSON.parse(file(".octonote/state.json"));
    state.items[NOTE].path = "../outside.md";
    put(".octonote/state.json", JSON.stringify(state));
    const r = await sync();
    expect(r.error.code).toBe("SYNC_STATE_INVALID");
    expect(fake.calls.some((c) => c.method !== "GET")).toBe(false);
    expect(readFileSync(outside, "utf8")).toBe("private\n");
  });

  it("never follows symbolic links, either way", async () => {
    await sync();
    const secret = join(dir, "..", "credentials");
    writeFileSync(secret, "aws_secret=1\n");
    // A new stack whose note is a link out, and a top-level link that looks like a note.
    put("Leak/.stack", "");
    symlinkSync(secret, join(dir, "Leak", "note.md"));
    symlinkSync(secret, join(dir, "Leak2.md"));
    // A tracked file replaced by a link, then changed online: the pull must not write through it.
    rmSync(join(dir, "Plan.md"));
    symlinkSync(secret, join(dir, "Plan.md"));
    editOnline(NOTE, "# Plan\n\nOnline.\n");
    const r = await sync();
    expect(r.errors.map((e: { path: string; code: string }) => [e.path, e.code]).sort()).toEqual([
      ["Leak", "SYMLINK_SKIPPED"],
      ["Leak2.md", "SYMLINK_SKIPPED"],
      ["Plan.md", "SYMLINK_SKIPPED"],
    ]);
    expect(posts()).toEqual([]);
    expect(fake.calls.some((c) => c.method === "PUT" || c.method === "PATCH")).toBe(false);
    expect(readFileSync(secret, "utf8")).toBe("aws_secret=1\n");
  });

  it("takes a stack's note and canvas from Octonote, never from the state", async () => {
    await sync();
    // A note outside the project that you could edit.
    const OTHER = `pag_${uuid(50)}`;
    fake.notes.set(OTHER, { id: OTHER, title: "Private", folderId: null, revision: 1, updatedAt: now(), content: "Private.\n", stackId: "stk_elsewhere" });
    const state = JSON.parse(file(".octonote/state.json"));
    state.stacks[STACK].noteId = OTHER;
    state.items[OTHER] = { ...state.items[SNOTE], revision: 0 };
    delete state.items[SNOTE];
    put(".octonote/state.json", JSON.stringify(state));
    put("Auth flow/note.md", file("Auth flow/note.md").replace("Login steps.", "Edited."));
    await sync();
    expect(fake.notes.get(OTHER)!.content).toBe("Private.\n");
    expect(fake.calls.some((c) => c.path.includes(OTHER))).toBe(false);
    expect(file("Auth flow/note.md")).not.toContain("Private.");
    expect(JSON.parse(file(".octonote/state.json")).stacks[STACK].noteId).toBe(SNOTE);
  });
});
