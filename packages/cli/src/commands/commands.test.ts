import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildProgram } from "../index.js";

const WS = "wsp_1";
const uuid = (n: number) => `0b6f1c8e-2d4a-4b6e-9f00-${String(n).padStart(12, "0")}`;
const CLC = `clc_${uuid(1)}`;
const CLP = [1, 2, 3].map((n) => `clp_${uuid(n)}`);
const PAG = `pag_${uuid(4)}`;
const CNV = `cnv_${uuid(5)}`;
const STU = `stu_${uuid(6)}`;
const VID = `vid_${uuid(7)}`;
const DCK = `dck_${uuid(8)}`;
const NTB = `ntb_${uuid(9)}`;

type Call = { method: string; path: string; body: unknown; timeout: boolean };
type Route = (call: Call) => unknown;

let calls: Call[];
let routes: Record<string, Route>;
let out: string;
let dir: string;

const ok = (result: unknown) =>
  new Response(JSON.stringify({ success: true, statusCode: 200, message: "", result }), { status: 200 });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "octonote-cli-"));
  process.env.OCTONOTE_CONFIG_DIR = dir;
  process.env.OCTONOTE_TOKEN = "tok";
  process.env.OCTONOTE_WORKSPACE = WS;
  process.env.OCTONOTE_API_URL = "https://api.test";
  process.env.OCTONOTE_WEB_URL = "https://app.test";
  calls = [];
  out = "";
  routes = {
    "GET /me": () => ({
      user: { id: "usr_me", name: "Me", email: "me@example.com" },
      memberships: [{ membership: { role: "OWNER" }, workspace: { id: WS, name: "Mine", slug: "mine" } }],
    }),
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const call: Call = {
      method: init.method ?? "GET",
      path: u.pathname + u.search,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      timeout: Boolean(init.signal),
    };
    calls.push(call);
    const route = routes[`${call.method} ${u.pathname}`];
    if (!route)
      return new Response(JSON.stringify({ success: false, statusCode: 404, message: "Not found", result: null }), { status: 404 });
    const result = route(call);
    return result instanceof Response ? result : ok(result);
  });
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    out += String(chunk);
    return true;
  });
  process.exitCode = undefined;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

const run = async (...args: string[]) => {
  await buildProgram().parseAsync(["node", "octonote", "--json", ...args]);
  return JSON.parse(out);
};
const sent = (method: string, path: string) => calls.find((c) => c.method === method && c.path.startsWith(path));

describe("collections", () => {
  it("composes a draft and saves it as a note in a project", async () => {
    routes[`POST /collections/${CLC}/compose`] = () => ({
      title: "Batteries",
      mode: "report",
      body: "Solid-state cells are safer [1].",
      sources: "## Sources\n1. ChatGPT",
      units: [{ status: "flagged", text: "They cost less.", reasons: ["not in clips"] }],
      checked: true,
    });
    routes[`POST /collections/${CLC}/save`] = () => ({ kind: "note", id: PAG, title: "Batteries", url: `https://app.test/n/${PAG}` });
    const result = await run("collection", "compose", CLC, "--mode", "report", "--save", "--project", "Research");
    expect(sent("POST", `/collections/${CLC}/compose`)!.body).toEqual({ mode: "report" });
    expect(sent("POST", `/collections/${CLC}/save`)!.body).toEqual({
      title: "Batteries",
      body: "Solid-state cells are safer [1].",
      sources: "## Sources\n1. ChatGPT",
      mode: "report",
      project: "Research",
    });
    expect(result.note.id).toBe(PAG);
    expect(result.flagged).toEqual([{ text: "They cost less.", reasons: ["not in clips"] }]);
  });

  it("refuses an unknown mode, and custom without instructions", async () => {
    let result = await run("collection", "compose", CLC, "--mode", "poem");
    expect(result.error.code).toBe("USAGE");
    out = "";
    result = await run("collection", "compose", CLC, "--mode", "custom");
    expect(result.error.message).toMatch(/--instructions/);
    expect(calls.some((c) => c.path.includes("/compose"))).toBe(false);
  });

  it("orders the named clips first and keeps the rest after them", async () => {
    const clips = CLP.map((id, i) => ({ id, content: `c${i}`, source: null, position: i, createdAt: "" }));
    routes[`GET /collections/${CLC}`] = () => ({ id: CLC, name: "B", clips });
    routes[`POST /collections/${CLC}/order`] = (c) => ({
      id: CLC,
      name: "B",
      clips: (c.body as { ids: string[] }).ids.map((id) => clips.find((x) => x.id === id)),
    });
    await run("collection", "order", CLC, CLP[2]!, CLP[0]!);
    expect(sent("POST", `/collections/${CLC}/order`)!.body).toEqual({ ids: [CLP[2], CLP[0], CLP[1]] });
  });

  it("adds a clip with where it came from", async () => {
    routes[`POST /collections/${CLC}/clips`] = (c) => ({ id: CLP[0], content: (c.body as { content: string }).content, source: null, position: 0, createdAt: "" });
    await run("clip", "add", CLC, "--text", "Hello", "--source-url", "https://example.com/a", "--source-title", "A page");
    expect(sent("POST", `/collections/${CLC}/clips`)!.body).toEqual({
      content: "Hello",
      source: { app: "web", url: "https://example.com/a", title: "A page" },
    });
  });
});

describe("AI", () => {
  it("generate makes a note titled from the first heading, without repeating it", async () => {
    routes["POST /ai/compose"] = () => ({ markdown: "# Backprop\n\nGradients flow back.\n", strategy: "x", kinds: ["quiz"] });
    routes[`POST /workspaces/${WS}/pages`] = (c) => ({ id: PAG, title: (c.body as { title: string }).title, projectId: null, updatedAt: "" });
    const result = await run("generate", "explain", "backprop");
    expect(sent("POST", "/ai/compose")!.body).toEqual({ request: "explain backprop" });
    expect(sent("POST", `/workspaces/${WS}/pages`)!.body).toEqual({ title: "Backprop", markdown: "Gradients flow back.\n" });
    expect(result).toMatchObject({ id: PAG, url: `https://app.test/n/${PAG}`, blocks: ["quiz"] });
  });

  it("studio create takes exactly one source", async () => {
    const result = await run("studio", "create", "--kind", "quiz", "--text", "abc", "--url", "https://x.test");
    expect(result.error.message).toMatch(/exactly one source/);
    expect(calls.some((c) => c.path === "/studio")).toBe(false);
  });

  it("studio create from a note, waiting until it's made", async () => {
    const row = (status: string) => ({ id: STU, title: "Quiz", kind: "quiz", status, sourceType: "item", sourceLabel: "Note", published: false, createdAt: "", updatedAt: "" });
    routes["POST /studio"] = () => row("running");
    routes[`GET /studio/${STU}`] = () => ({ ...row("succeeded"), spec: { questions: [] } });
    const result = await run("studio", "create", "--kind", "quiz", "--from", PAG, "--wait");
    expect(sent("POST", "/studio")!.body).toEqual({ workspaceId: WS, kind: "quiz", source: { type: "item", id: PAG } });
    expect(result).toMatchObject({ id: STU, status: "succeeded", url: `https://app.test/workspace/interactivity/${STU}`, spec: { questions: [] } });
  });

  it("video create --note puts the video block in the note", async () => {
    routes["POST /ai/videos"] = () => ({ id: VID, status: "queued", orientation: "portrait", title: null, progress: null, url: null, posterUrl: null, duration: null, error: null });
    routes[`POST /pages/${PAG}/markdown/append`] = () => ({ id: PAG, title: "N", projectId: null, updatedAt: "" });
    const result = await run("video", "create", "how", "attention", "works", "--portrait", "--note", PAG);
    expect(sent("POST", "/ai/videos")!.body).toEqual({ workspaceId: WS, concept: "how attention works", orientation: "portrait" });
    expect(sent("POST", `/pages/${PAG}/markdown/append`)!.body).toEqual({ markdown: `\`\`\`video\n{"videoId":"${VID}"}\n\`\`\`\n` });
    expect(result.note.id).toBe(PAG);
  });
});

describe("pictures", () => {
  it("saves a canvas as a PNG", async () => {
    routes[`GET /extension/items/${CNV}/image`] = () => new Response(new Uint8Array([137, 80, 78, 71]), { status: 200 });
    const file = join(dir, "c.png");
    const result = await run("canvas", "image", CNV, "-o", file);
    expect(result).toEqual({ kind: "canvas", id: CNV, file });
    expect([...readFileSync(file)]).toEqual([137, 80, 78, 71]);
  });

  it("says how to get a picture when the canvas has none yet", async () => {
    const result = await run("canvas", "image", CNV);
    expect(result.error.code).toBe("NO_IMAGE");
    expect(result.error.hint).toMatch(/open it once/);
  });
});

describe("sharing and activity", () => {
  const share = (email: string, status = "active") => ({ id: `shr_${email}`, role: "viewer", status, user: { name: email, email }, pendingEmail: null });

  it("access lists people, the link setting and publishing", async () => {
    routes[`GET /page/${PAG}/shares`] = () => [share("sam@example.com"), share("old@example.com", "revoked")];
    routes[`GET /page/${PAG}/publish`] = () => ({ published: true, publicUrl: "https://app.test/p/x", publishedVia: null });
    routes[`GET /pages/${PAG}`] = () => ({ id: PAG, sharing: { linkAccess: "anyone_with_link", linkRole: "editor" } });
    const result = await run("access", PAG);
    expect(result).toMatchObject({ link: "edit", published: true, publicUrl: "https://app.test/p/x" });
    expect(result.people.map((p: { email: string }) => p.email)).toEqual(["sam@example.com"]);
  });

  it("unshare removes the person's share by email", async () => {
    routes[`GET /page/${PAG}/shares`] = () => [share("sam@example.com")];
    routes["DELETE /shares/shr_sam@example.com"] = () => new Response(null, { status: 204 });
    await run("unshare", PAG, "--email", "Sam@Example.com");
    expect(sent("DELETE", "/shares/")!.path).toBe("/shares/shr_sam@example.com");
  });

  it("activity names items and says which changes were yours", async () => {
    for (const kind of ["pages", "canvases", "stacks", "projects", "decks"])
      routes[`GET /workspaces/${WS}/${kind}`] = () => (kind === "pages" ? [{ id: PAG, title: "Plan", updatedAt: "" }] : []);
    routes[`GET /workspaces/${WS}/change-events`] = () => [
      { id: "evt_1", userId: "usr_me", entityType: "page", entityId: PAG, action: "page.update", createdAt: "2026-11-20T10:00:00Z" },
    ];
    const result = await run("activity", "--item", PAG, "--limit", "5");
    expect(sent("GET", `/workspaces/${WS}/change-events`)!.path).toBe(`/workspaces/${WS}/change-events?limit=5&entityId=${PAG}`);
    expect(result).toEqual([{ id: "evt_1", action: "page.update", itemKind: "note", itemId: PAG, title: "Plan", by: "you", at: "2026-11-20T10:00:00Z" }]);
  });
});

describe("decks", () => {
  const deckRow = (slides: unknown[]) => ({ id: DCK, title: "Talk", projectId: null, updatedAt: "", document: { version: 1, slides } });
  const slide = (title: string, extra: Record<string, unknown> = {}) => ({
    id: `s_${title}`,
    elements: [{ id: "t", kind: "text", role: "title", x: 0, y: 0, w: 800, h: 80, blocks: [{ id: "h", type: "heading", props: { level: 2 }, content: [{ type: "text", text: title }] }] }],
    animations: [],
    notes: "",
    ...extra,
  });

  it("deck from a note sends the options and returns the link", async () => {
    routes[`POST /workspaces/${WS}/decks/from`] = () => deckRow([slide("Talk"), slide("Idea")]);
    const result = await run("deck", "from", PAG, "--split", "divider", "--keep-text");
    expect(sent("POST", `/workspaces/${WS}/decks/from`)!.body).toEqual({
      source: { kind: "page", id: PAG, split: "divider" },
      textToNotes: false,
      onePerSlide: true,
    });
    expect(result).toMatchObject({ kind: "deck", id: DCK, url: `https://app.test/d/${DCK}`, slides: 2 });
  });

  it("deck from --ai asks the server to design it, with time to think", async () => {
    routes[`POST /workspaces/${WS}/decks/from`] = () => deckRow([slide("Talk")]);
    await run("deck", "from", PAG, "--ai");
    const call = sent("POST", `/workspaces/${WS}/decks/from`)!;
    expect(call.body).toMatchObject({ source: { kind: "page", id: PAG, split: "heading" }, design: "ai" });
    expect(call.timeout).toBe(true);
  });

  it("deck from refuses a canvas and an unknown split", async () => {
    let result = await run("deck", "from", CNV);
    expect(result.error.message).toMatch(/note, stack or project, not a canvas/);
    out = "";
    result = await run("deck", "from", PAG, "--split", "paragraph");
    expect(result.error.code).toBe("USAGE");
    expect(calls.some((c) => c.path.includes("/decks"))).toBe(false);
  });

  it("deck create sends slide markdown", async () => {
    const file = join(dir, "talk.md");
    writeFileSync(file, "# Talk\n???\nHi\n---\n## Idea");
    routes[`POST /workspaces/${WS}/decks`] = () => deckRow([slide("Talk"), slide("Idea")]);
    await run("deck", "create", "Talk", "--file", file);
    expect(sent("POST", `/workspaces/${WS}/decks`)!.body).toEqual({ title: "Talk", markdown: "# Talk\n???\nHi\n---\n## Idea" });
  });

  it("deck show prints an outline agents can read", async () => {
    const quiz = { id: "q", kind: "block", x: 500, y: 0, w: 400, h: 300, blocks: [{ id: "b", type: "interactive", props: { kind: "quiz" } }] };
    routes[`GET /decks/${DCK}`] = () =>
      deckRow([
        slide("Check", { elements: [slide("Check").elements[0], quiz], animations: [{ trigger: "click" }, { trigger: "with" }], notes: "Ask first" }),
        slide("Diagram", { elements: [{ id: "c", kind: "canvas", canvasId: CNV, itemId: null, x: 0, y: 0, w: 960, h: 540 }, slide("Diagram").elements[0]], hidden: true }),
      ]);
    const result = await run("deck", "show", DCK);
    expect(result.slides).toEqual([
      { n: 1, title: "Check", objects: ["text", "quiz"], clicks: 1, notes: "Ask first" },
      { n: 2, title: "Diagram", objects: ["canvas", "text"], canvas: CNV, hidden: true, notes: "" },
    ]);
  });

  it("decks are listed inside projects (also with the old words) and renamed by title", async () => {
    routes["GET /workspaces/" + WS + "/projects"] = () => [{ id: NTB, name: "Course", updatedAt: "" }];
    routes[`GET /projects/${NTB}`] = () => ({ project: { id: NTB, name: "Course" }, notes: [], canvases: [], stacks: [], decks: [{ id: DCK, title: "Week 1", updatedAt: "" }] });
    const list = await run("list", "--notebook", NTB, "--kind", "presentation");
    expect(list.map((i: { kind: string; id: string }) => [i.kind, i.id])).toEqual([["deck", DCK]]);
    out = "";
    routes[`GET /decks/${DCK}`] = () => ({ id: DCK, title: "Week 1", updatedAt: "", document: { version: 1, slides: [] } });
    expect((await run("presentation", "show", DCK)).kind).toBe("deck");
    out = "";
    routes[`PATCH /decks/${DCK}`] = (c) => ({ id: DCK, title: (c.body as { title: string }).title, updatedAt: "" });
    await run("rename", DCK, "Week one");
    expect(sent("PATCH", `/decks/${DCK}`)!.body).toEqual({ title: "Week one" });
  });
});

describe("stacks and projects (2026-12 names)", () => {
  const STK = `stk_${uuid(10)}`;
  const PRJ = `prj_${uuid(13)}`;
  const NOTE = `pag_${uuid(11)}`;
  const CANVAS = `cnv_${uuid(12)}`;
  let err: string;
  const stackRow = { id: STK, name: "Auth", projectId: NTB, updatedAt: "", noteId: NOTE, canvasId: CANVAS };

  beforeEach(() => {
    err = "";
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      err += String(chunk);
      return true;
    });
    routes[`GET /workspaces/${WS}/projects`] = () => [{ id: NTB, name: "Course", updatedAt: "" }];
    routes[`POST /workspaces/${WS}/stacks`] = () => stackRow;
    routes[`PATCH /stacks/${STK}`] = () => stackRow;
    routes[`PUT /pages/${NOTE}/markdown`] = () => ({});
    routes[`GET /stacks/${STK}`] = () => stackRow;
    routes[`GET /stacks/${PRJ}`] = () => ({ ...stackRow, id: PRJ });
    routes[`POST /workspaces/${WS}/projects`] = (c) => ({ id: NTB, name: (c.body as { name: string }).name, updatedAt: "" });
  });

  const noteFile = () => {
    const file = join(dir, "auth.md");
    writeFileSync(file, "# Auth\n\nTokens.");
    return file;
  };

  it("stack create makes a note + canvas in a project, with kind stack", async () => {
    const result = await run("stack", "create", "Auth", "--note", noteFile(), "--project", "Course", "--view", "notes");
    expect(sent("POST", `/workspaces/${WS}/stacks`)!.body).toEqual({ name: "Auth", projectId: NTB });
    expect(sent("PATCH", `/stacks/${STK}`)!.body).toEqual({ settings: { defaultView: "notes" } });
    expect(sent("PUT", `/pages/${NOTE}/markdown`)!.body).toEqual({ markdown: "# Auth\n\nTokens." });
    expect(result).toMatchObject({ kind: "stack", id: STK, projectId: NTB, noteId: NOTE, canvasId: CANVAS, url: `https://app.test/stack/${STK}` });
    expect(err).toBe("");
  });

  it("split still works as a hidden alias of stack, and -n / --notebook as one of --project", async () => {
    const result = await run("split", "create", "Auth", "-n", "Course");
    expect(sent("POST", `/workspaces/${WS}/stacks`)!.body).toEqual({ name: "Auth", projectId: NTB });
    expect(result.kind).toBe("stack");
    const help = buildProgram().helpInformation();
    expect(help).toMatch(/^\s+stack\b/m);
    expect(help).not.toMatch(/^\s+split\b/m);
  });

  it("stack show takes old prj_ ids too", async () => {
    const result = await run("stack", "show", PRJ);
    expect(result).toMatchObject({ kind: "stack", id: PRJ, noteId: NOTE, canvasId: CANVAS, url: `https://app.test/stack/${PRJ}` });
  });

  it("project create makes a folder, with kind project", async () => {
    const result = await run("project", "create", "Course");
    expect(sent("POST", `/workspaces/${WS}/projects`)!.body).toEqual({ name: "Course" });
    expect(result).toMatchObject({ kind: "project", id: NTB, title: "Course", url: `https://app.test/project/${NTB}` });
    expect(calls.some((c) => c.path.startsWith(`/workspaces/${WS}/stacks`))).toBe(false);
    expect(err).toBe("");
  });

  it("old-style project create --note still makes a stack, with a warning", async () => {
    const result = await run("project", "create", "Auth", "--note", noteFile(), "--notebook", "Course");
    expect(sent("POST", `/workspaces/${WS}/stacks`)!.body).toEqual({ name: "Auth", projectId: NTB });
    expect(calls.some((c) => c.method === "POST" && c.path === `/workspaces/${WS}/projects`)).toBe(false);
    expect(result).toMatchObject({ kind: "stack", id: STK });
    expect(err).toContain("`project create --note` now makes a stack; use `octonote stack create`");
  });

  it("old-style project create --view / --canvas-mermaid also make a stack", async () => {
    const mmd = join(dir, "f.mmd");
    writeFileSync(mmd, "graph TD\n A-->B");
    routes[`PUT /canvases/${CANVAS}/mermaid`] = () => ({});
    const result = await run("project", "create", "Auth", "--canvas-mermaid", mmd, "--view", "canvas");
    expect(sent("PUT", `/canvases/${CANVAS}/mermaid`)!.body).toEqual({ mermaid: "graph TD\n A-->B" });
    expect(result.kind).toBe("stack");
    expect(err).toContain("now makes a stack");
  });

  it("project show prj_… still shows the stack, with a warning", async () => {
    const result = await run("project", "show", PRJ);
    expect(result).toMatchObject({ kind: "stack", id: PRJ, noteId: NOTE, canvasId: CANVAS });
    expect(err).toContain("`project show prj_…` now shows a stack; use `octonote stack show`");
  });

  it("project show lists a folder's items with the new kinds", async () => {
    routes[`GET /projects/${NTB}`] = () => ({
      project: { id: NTB, name: "Course", updatedAt: "" },
      notes: [{ id: NOTE, title: "N", updatedAt: "" }],
      canvases: [],
      stacks: [{ id: STK, name: "Auth", updatedAt: "" }],
      decks: [],
    });
    const result = await run("project", "show", "Course");
    expect(result.kind).toBe("project");
    expect(result.items.map((i: { kind: string }) => i.kind)).toEqual(["note", "stack"]);
    expect(err).toBe("");
  });

  it("notebook still works as a hidden alias of project", async () => {
    routes[`GET /workspaces/${WS}/projects`] = () => [{ id: NTB, name: "Course", updatedAt: "", counts: { notes: 1, canvases: 2, stacks: 3 } }];
    const list = await run("notebook", "list");
    expect(list).toEqual([expect.objectContaining({ kind: "project", id: NTB, counts: { notes: 1, canvases: 2, stacks: 3 } })]);
    out = "";
    expect((await run("notebook", "create", "Other")).kind).toBe("project");
    const help = buildProgram().helpInformation();
    expect(help).toMatch(/^\s+project\b/m);
    expect(help).not.toMatch(/^\s+notebook\b/m);
  });

  it("--project and its hidden alias --notebook put a note in a project", async () => {
    routes[`POST /workspaces/${WS}/pages`] = (c) => ({ id: PAG, title: (c.body as { title: string }).title, projectId: NTB, updatedAt: "" });
    await run("note", "create", "A", "--project", "Course");
    expect(sent("POST", `/workspaces/${WS}/pages`)!.body).toEqual({ title: "A", projectId: NTB });
    calls = [];
    out = "";
    await run("note", "create", "B", "--notebook", "Course");
    expect(sent("POST", `/workspaces/${WS}/pages`)!.body).toEqual({ title: "B", projectId: NTB });
  });

  it("move takes --project (and --notebook)", async () => {
    routes[`GET /projects/${NTB}`] = () => ({ project: { id: NTB, name: "Course" } });
    routes[`POST /pages/${PAG}/move`] = () => ({ id: PAG, title: "A", projectId: NTB, updatedAt: "" });
    const moved = await run("move", PAG, "--project", NTB);
    expect(sent("POST", `/pages/${PAG}/move`)!.body).toEqual({ projectId: NTB });
    expect(moved).toMatchObject({ kind: "note", projectId: NTB });
    calls = [];
    out = "";
    await run("move", PAG, "--notebook", "Course");
    expect(sent("POST", `/pages/${PAG}/move`)!.body).toEqual({ projectId: NTB });
    out = "";
    routes[`POST /stacks/${STK}/move`] = () => ({ ...stackRow, projectId: NTB });
    await run("move", STK, "--project", NTB);
    expect(sent("POST", `/stacks/${STK}/move`)!.body).toEqual({ projectId: NTB });
    out = "";
    const bad = await run("move", NTB, "--project", "Course");
    expect(bad.error.message).toBe("Projects can't go inside projects.");
  });

  it("list --kind takes stack and project, and the old split and notebook", async () => {
    for (const kind of ["pages", "canvases", "stacks", "projects", "decks"])
      routes[`GET /workspaces/${WS}/${kind}`] = () =>
        kind === "stacks" ? [{ id: STK, name: "Auth", updatedAt: "" }] : kind === "projects" ? [{ id: NTB, name: "Course", updatedAt: "" }] : [];
    const stacks = await run("list", "--kind", "stack");
    expect(stacks.map((i: { kind: string; id: string }) => [i.kind, i.id])).toEqual([["stack", STK]]);
    out = "";
    expect((await run("list", "--kind", "splits")).map((i: { id: string }) => i.id)).toEqual([STK]);
    out = "";
    const folders = await run("list", "--kind", "project");
    expect(folders.map((i: { kind: string; id: string }) => [i.kind, i.id])).toEqual([["project", NTB]]);
    out = "";
    const old = await run("list", "--kind", "notebooks");
    expect(old.map((i: { id: string }) => i.id)).toEqual([NTB]);
  });
});

describe("folders inside projects", () => {
  const FQ1 = `fld_${uuid(21)}`;
  const FRS = `fld_${uuid(22)}`;
  const FNEW = `fld_${uuid(23)}`;
  const folders = () => [
    { id: FQ1, projectId: NTB, parentId: null, name: "Q1", position: 0 },
    { id: FRS, projectId: NTB, parentId: FQ1, name: "Research", position: 0 },
  ];

  beforeEach(() => {
    routes[`GET /workspaces/${WS}/projects`] = () => [{ id: NTB, name: "Course", updatedAt: "" }];
    routes[`GET /projects/${NTB}/folders`] = folders;
    routes[`GET /workspaces/${WS}/folders`] = folders;
  });

  it("puts a new note in a folder by path (with --project) or by id alone", async () => {
    routes[`POST /workspaces/${WS}/pages`] = () => ({ id: PAG, title: "A", projectId: NTB, folderId: FRS, updatedAt: "" });
    const made = await run("note", "create", "A", "--project", "Course", "--folder", "q1/research");
    expect(sent("POST", `/workspaces/${WS}/pages`)!.body).toEqual({ title: "A", projectId: NTB, folderId: FRS });
    expect(made).toMatchObject({ kind: "note", projectId: NTB, folderId: FRS });
    calls = [];
    out = "";
    routes[`POST /workspaces/${WS}/canvases`] = () => ({ id: CNV, title: "C", projectId: NTB, folderId: FQ1, updatedAt: "" });
    await run("canvas", "create", "C", "--folder", FQ1);
    expect(sent("POST", `/workspaces/${WS}/canvases`)!.body).toEqual({ title: "C", projectId: NTB, folderId: FQ1 });
    calls = [];
    out = "";
    // "/" is the project's top level.
    routes[`POST /workspaces/${WS}/decks`] = () => ({ id: DCK, title: "D", projectId: NTB, folderId: null, updatedAt: "", document: { slides: [] } });
    await run("deck", "create", "D", "--project", "Course", "--folder", "/");
    expect(sent("POST", `/workspaces/${WS}/decks`)!.body).toEqual({ title: "D", projectId: NTB });
  });

  it("refuses a folder path without a project, and names the missing folder", async () => {
    let result = await run("note", "create", "A", "--folder", "Q1");
    expect(result.error).toMatchObject({ code: "USAGE", message: 'Which project is the folder "Q1" in?' });
    out = "";
    result = await run("note", "create", "A", "--project", "Course", "--folder", "Q1/Nope");
    expect(result.error).toMatchObject({ code: "NOT_FOUND", message: 'No folder called "Nope" in "Q1".' });
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("folder create / rename / move / delete talk to the folder routes", async () => {
    routes[`POST /projects/${NTB}/folders`] = (c) => ({ id: FNEW, projectId: NTB, position: 1, ...(c.body as object) });
    const made = await run("folder", "create", "Drafts", "--project", "Course", "--parent", "Q1");
    expect(sent("POST", `/projects/${NTB}/folders`)!.body).toEqual({ name: "Drafts", parentId: FQ1 });
    expect(made).toMatchObject({ kind: "folder", id: FNEW, path: "Q1/Drafts", depth: 2, url: `https://app.test/project/${NTB}?folder=${FNEW}` });

    calls = [];
    out = "";
    // A path makes the missing folders on the way and reuses existing ones.
    await run("folder", "create", "Q1/Research/Notes", "--project", "Course");
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{ name: "Notes", parentId: FRS }]);

    out = "";
    routes[`PATCH /folders/${FRS}`] = (c) => ({ ...folders()[1], ...(c.body as object) });
    expect((await run("folder", "rename", "Q1/Research", "Reading", "--project", "Course")).name).toBe("Reading");
    expect(sent("PATCH", `/folders/${FRS}`)!.body).toEqual({ name: "Reading" });

    out = "";
    routes[`POST /folders/${FRS}/move`] = () => ({ ...folders()[1], parentId: null });
    expect((await run("folder", "move", FRS, "--top"))).toMatchObject({ id: FRS, parentId: null });
    expect(sent("POST", `/folders/${FRS}/move`)!.body).toEqual({ parentId: null });

    out = "";
    let result = await run("folder", "delete", FRS);
    expect(result.error.code).toBe("USAGE");
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    out = "";
    routes[`DELETE /folders/${FRS}`] = () => new Response(null, { status: 204 });
    result = await run("folder", "delete", FRS, "--yes");
    expect(result).toEqual({ kind: "folder", id: FRS, projectId: NTB, deleted: true });
  });

  it("folder list prints the tree depth first", async () => {
    const list = await run("folder", "list", "--project", "Course");
    expect(list.map((f: { path: string; depth: number }) => [f.path, f.depth])).toEqual([["Q1", 1], ["Q1/Research", 2]]);
  });

  it("move --folder: by id, by path in the item's own project, and to the top level", async () => {
    routes[`POST /pages/${PAG}/move`] = (c) => ({ id: PAG, title: "A", updatedAt: "", ...(c.body as object) });
    await run("move", PAG, "--folder", FRS);
    expect(sent("POST", `/pages/${PAG}/move`)!.body).toEqual({ projectId: NTB, folderId: FRS });
    calls = [];
    out = "";
    routes[`GET /pages/${PAG}`] = () => ({ id: PAG, title: "A", projectId: NTB, folderId: FRS });
    const moved = await run("move", PAG, "--folder", "Q1");
    expect(sent("POST", `/pages/${PAG}/move`)!.body).toEqual({ projectId: NTB, folderId: FQ1 });
    expect(moved).toMatchObject({ kind: "note", projectId: NTB, folderId: FQ1 });
    calls = [];
    out = "";
    await run("move", PAG, "--folder", "/");
    expect(sent("POST", `/pages/${PAG}/move`)!.body).toEqual({ projectId: NTB, folderId: null });
    out = "";
    expect((await run("move", PAG, "--out", "--folder", "Q1")).error.code).toBe("USAGE");
    out = "";
    expect((await run("move", FRS, "--folder", "Q1")).error.message).toBe("That's a folder.");
  });

  it("project show includes the folder tree, and list --folder filters", async () => {
    routes[`GET /projects/${NTB}`] = () => ({
      project: { id: NTB, name: "Course", updatedAt: "" },
      notes: [{ id: PAG, title: "N", folderId: FRS, updatedAt: "" }],
      canvases: [{ id: CNV, title: "C", folderId: null, updatedAt: "" }],
      stacks: [],
      decks: [],
      folders: folders(),
    });
    const shown = await run("project", "show", "Course");
    expect(shown.folders.map((f: { id: string; path: string }) => [f.id, f.path])).toEqual([[FQ1, "Q1"], [FRS, "Q1/Research"]]);
    expect(shown.items.map((i: { id: string; folderId: string | null }) => [i.id, i.folderId])).toEqual([[PAG, FRS], [CNV, null]]);
    out = "";
    expect((await run("list", "--project", "Course", "--folder", "Q1/Research")).map((i: { id: string }) => i.id)).toEqual([PAG]);
    out = "";
    expect((await run("list", "--project", "Course", "--folder", "/")).map((i: { id: string }) => i.id)).toEqual([CNV]);
  });
});
