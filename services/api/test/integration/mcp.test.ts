/**
 * The MCP server end to end: a real MCP SDK client talks Streamable HTTP to
 * the controller (served by Fastify on a random port) with an OAuth token
 * from the real flow, against real Postgres. Checks sign-in is required,
 * tools act as the signed-in person only, and errors come back readable.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import Fastify, { type FastifyInstance } from "fastify";
import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { McpController } from "../../src/api/v1/controller/mcp.controller";
import { WorkspaceMembersRepository } from "../../src/db/repository/workspace-members.repository";
import { ComposeAiService } from "../../src/service/compose-ai.service";
import { McpToolsService } from "../../src/service/mcp-tools.service";

import { mcpResource } from "../../src/service/oauth.service";
import { createHarness, type Harness } from "./harness";

let h: Harness;
let app: FastifyInstance;
let base: string;
let alice: Awaited<ReturnType<Harness["signIn"]>>;
let bob: Awaited<ReturnType<Harness["signIn"]>>;

beforeEach(async () => {
  h = await createHarness();
  alice = await h.signIn("alice@example.com");
  bob = await h.signIn("bob@example.com");
  const tools = new McpToolsService(
    new WorkspaceMembersRepository(h.db),
    h.pages,
    h.canvases,
    h.stacks,
    h.projects,
    h.noteMarkdown,
    h.canvasDiagrams,
    h.settings,
    h.shares,
    h.figures,
    undefined,
    h.decks,
    h.folders,
  );
  const controller = new McpController(h.oauth, tools, h.activity, h.noteComments, new ComposeAiService(), {} as never);
  app = Fastify();
  app.all("/mcp", (req, reply) => controller.handle(req, reply));
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address() as { port: number };
  base = `http://127.0.0.1:${address.port}`;
  process.env.PUBLIC_API_URL = base;
});

afterEach(async () => {
  delete process.env.PUBLIC_API_URL;
  await app.close();
});

/** The full OAuth flow for `userId`, returning an access token for /mcp. */
async function tokenFor(userId: string) {
  const client = await h.oauth.register({ client_name: "Test", redirect_uris: ["https://client.test/cb"] });
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const started = await h.oauth.authorize(base, {
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: "https://client.test/cb",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: mcpResource(base),
  });
  const requestId = new URL((started as { redirect: string }).redirect).searchParams.get("request")!;
  const code = new URL((await h.oauth.approve(base, requestId, userId)).redirect).searchParams.get("code")!;
  const tokens = await h.oauth.token(base, { grant_type: "authorization_code", code, code_verifier: verifier });
  return tokens.access_token;
}

async function connect(token: string) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }),
  );
  return client;
}

type ToolResult = { content: { type: string; text: string }[]; isError?: boolean };
const call = async (client: Client, name: string, args: Record<string, unknown>) => {
  const r = (await client.callTool({ name, arguments: args })) as ToolResult;
  return { ...r, json: JSON.parse(r.content[0]!.text) };
};

describe("mcp card view", () => {
  it("compiles in a browser (escapes inside the template string survive)", async () => {
    const { previewHtml } = await import("../../src/mcp/preview-view");
    const html = previewHtml();
    const script = html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"));
    // Parse only: throws a SyntaxError if an escape turned into a raw newline.
    expect(() => new Function(script)).not.toThrow();
  });
});

describe("mcp server", () => {
  it("requires a token and says where to sign in (RFC 9728)", async () => {
    const res = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain(`resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`);

    const bad = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: "Bearer ona_nope" }, body: "{}" });
    expect(bad.status).toBe(401);
    expect(bad.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("lists the tools with read-only and destructive hints", async () => {
    const client = await connect(await tokenFor(alice.id));
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const name of ["search", "fetch", "list_items", "create_note", "update_note", "create_canvas", "redraw_canvas", "create_stack", "create_split", "create_project", "create_notebook", "create_deck", "rename", "move", "publish", "share", "set_link_access", "delete"]) {
      expect(byName[name], name).toBeTruthy();
    }
    // Every tool states all three hints and a title (directory reviews check them).
    for (const t of tools) {
      expect(t.annotations, t.name).toMatchObject({
        title: expect.any(String),
        readOnlyHint: expect.any(Boolean),
        destructiveHint: expect.any(Boolean),
        openWorldHint: expect.any(Boolean),
      });
    }
    expect(byName.search!.annotations?.readOnlyHint).toBe(true);
    expect(byName.publish!.annotations?.openWorldHint).toBe(true);
    expect(byName.update_note!.annotations?.destructiveHint).toBe(true);
    expect(byName.delete!.annotations?.destructiveHint).toBe(true);
    expect(byName.create_note!.annotations?.destructiveHint).toBe(false);
    await client.close();
  });

  it("writes and reads notes, canvases and notebooks as the signed-in person", async () => {
    const client = await connect(await tokenFor(alice.id));
    const nb = (await call(client, "create_notebook", { name: "Research" })).json;
    const note = (await call(client, "create_note", { title: "Caching plan", markdown: "# Caching\n\nUse **Redis**.", notebook: "Research" })).json;
    expect(note.url).toContain(`/n/${note.id}`);
    await call(client, "update_note", { id: note.id, markdown: "- add TTLs", mode: "append" });

    const fetched = (await call(client, "fetch", { id: note.id })).json;
    expect(fetched.text).toContain("Redis");
    expect(fetched.text).toContain("add TTLs");

    const canvas = (await call(client, "create_canvas", { title: "Classes", mermaid: "classDiagram\n  Cache <|-- Redis\n  click Redis href \"https://example.com/redis\"" })).json;
    expect(canvas.id).toMatch(/^cnv_/);

    const found = (await call(client, "search", { query: "caching" })).json;
    expect(found.results.map((r: { id: string }) => r.id)).toContain(note.id);
    const inNb = (await call(client, "list_items", { notebook: nb.id })).json;
    expect(inNb.map((i: { id: string }) => i.id)).toEqual([note.id]);
    await client.close();
  });

  it("makes decks, and renames, moves, lists, reads and deletes them", async () => {
    const client = await connect(await tokenFor(alice.id));
    const nb = (await call(client, "create_notebook", { name: "Talks" })).json;
    const note = (await call(client, "create_note", { title: "Caching", markdown: "Intro.\n\n## Why\n\n- speed\n\n## How\n\n- Redis" })).json;
    const fromNote = (await call(client, "create_deck", { from: note.id })).json;
    expect(fromNote).toMatchObject({ kind: "deck", title: "Caching", slides: 3 });
    expect(fromNote.url).toContain(`/d/${fromNote.id}`);

    const written = (await call(client, "create_deck", { title: "Talk", markdown: "# Talk\n???\nHello\n---\n## Point\n- one", notebook: "Talks" })).json;
    expect(written.slides).toBe(2);
    const text = (await call(client, "fetch", { id: written.id })).json.text;
    expect(text).toContain("1. Talk [");
    expect(text).toContain("notes: Hello");
    expect(text).toContain("2. Point [");

    expect((await call(client, "rename", { id: written.id, name: "Talk v2" })).json.title).toBe("Talk v2");
    expect((await call(client, "move", { id: fromNote.id, notebook: nb.id })).json.projectId).toBe(nb.id);
    const inNb = (await call(client, "list_items", { notebook: nb.id, kind: "deck" })).json;
    expect(inNb.map((i: { id: string }) => i.id).sort()).toEqual([fromNote.id, written.id].sort());
    expect((await call(client, "list_items", { kind: "deck" })).json).toHaveLength(2);

    expect((await call(client, "delete", { id: written.id })).json.deleted).toBe(true);
    expect((await call(client, "fetch", { id: written.id })).isError).toBe(true);
    await client.close();
  });

  it("can't touch someone else's items, and errors are readable", async () => {
    const aliceNote = await h.noteMarkdown.create(await firstWorkspace(alice.id), { title: "Private", markdown: "secret" }, alice.id);
    const client = await connect(await tokenFor(bob.id));
    const r = await call(client, "fetch", { id: aliceNote.id });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.json)).not.toContain("secret");

    const badMermaid = await call(client, "create_canvas", { title: "x", mermaid: "sequenceDiagram\n A->>B: hi" });
    expect(badMermaid.isError).toBe(true);
    expect(badMermaid.json.message).toMatch(/can become canvases/);
    await client.close();
  });

  it("serves the inline card (MCP Apps) and fills it from tool results", async () => {
    const client = await connect(await tokenFor(alice.id));
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect((byName.create_note!._meta as { ui?: { resourceUri?: string } }).ui?.resourceUri).toBe("ui://octonote/preview");
    expect((byName.create_note!._meta as Record<string, unknown>)["ui/resourceUri"]).toBe("ui://octonote/preview");
    expect(byName.search!._meta?.ui).toBeUndefined();

    const { resources } = await client.listResources();
    expect(resources.find((r) => r.uri === "ui://octonote/preview")?.mimeType).toBe("text/html;profile=mcp-app");
    const read = await client.readResource({ uri: "ui://octonote/preview" });
    const page = read.contents[0] as { text: string; mimeType: string; _meta?: { ui?: { csp?: { resourceDomains?: string[] } } } };
    expect(page.mimeType).toBe("text/html;profile=mcp-app");
    expect(page.text).toContain("ui/initialize");
    expect(page.text).toContain("appInfo"); // the ext-apps schema requires appInfo, not clientInfo
    expect(page._meta?.ui?.csp?.resourceDomains).toContain("https://cdn.jsdelivr.net");

    const r = (await client.callTool({
      name: "create_note",
      arguments: { title: "Card test", markdown: "# Card test\n\n- [ ] first step\n\n```mermaid\ngraph LR\n  A-->B\n```" },
    })) as { content: { text: string }[]; structuredContent?: { preview?: Record<string, unknown> } };
    const preview = r.structuredContent!.preview!;
    expect(preview).toMatchObject({ kind: "note", title: "Card test", publicUrl: null });
    expect(String(preview.html)).toContain("first step");
    expect(String(preview.html)).toContain("mermaid");
    // The model gets the short JSON result, not the card's HTML.
    expect(r.content[0]!.text).not.toContain("<h1");
    await client.close();
  });

  it("draws a note's custom apps and interactive blocks as embeds, outside the HTML budget", async () => {
    const client = await connect(await tokenFor(alice.id));
    const app = { title: "Three steps", description: "Watch the formula split.", html: `<!doctype html><html><body><p>${"x".repeat(80_000)}</p></body></html>` };
    const map = { nodes: [{ id: "r", label: "Attention" }, { id: "a", label: "Dot", parent: "r" }] };
    const markdown = [
      "Intro.",
      "```custom\n" + JSON.stringify(app) + "\n```",
      "```mindmap\n" + JSON.stringify(map) + "\n```",
      "The last line, after a big app.",
    ].join("\n\n");
    const r = (await client.callTool({ name: "create_note", arguments: { title: "Embeds", markdown } })) as {
      structuredContent?: { preview?: { noteId: string; html: string; embeds: Record<string, unknown>[] } };
    };
    const { noteId, html, embeds } = r.structuredContent!.preview!;
    expect(html).toContain("The last line, after a big app.");
    expect(html.match(/class="ox-embed" data-e="\d"/g)).toHaveLength(2);
    // The app's code stays out of the result; the card fetches it on Run.
    expect(JSON.stringify(r.structuredContent).length).toBeLessThan(20_000);
    expect(embeds[0]).toMatchObject({ kind: "custom", title: "Three steps", description: "Watch the formula split." });
    expect(embeds[1]).toEqual({ kind: "block", type: "Mind map", title: "Mind map" });

    const run = (await client.callTool({ name: "note_embed", arguments: { noteId, blockId: embeds[0]!.blockId } })) as unknown as {
      structuredContent: { srcdoc: string; nonce: string };
    };
    expect(run.structuredContent.srcdoc).toContain("Content-Security-Policy");
    expect(run.structuredContent.srcdoc).toContain("__OX_THEME__");
    expect(run.structuredContent.srcdoc).toContain(run.structuredContent.nonce);
    expect(run.structuredContent.srcdoc).toContain("xxxxxxxx");
    const missing = (await client.callTool({ name: "note_embed", arguments: { noteId, blockId: "nope" } })) as { isError?: boolean };
    expect(missing.isError).toBe(true);
    await client.close();
  });

  it("runs the card's comment loop: the card saves, the assistant reads and applies", async () => {
    const client = await connect(await tokenFor(alice.id));
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    // Card-only tools are hidden from the model (MCP Apps + ChatGPT's own key).
    for (const name of ["note_comment_create", "note_comment_status", "note_comment_retry", "note_comment_cancel"]) {
      const meta = byName[name]!._meta as Record<string, unknown> & { ui?: { visibility?: string[] } };
      expect(meta.ui?.visibility, name).toEqual(["app"]);
      expect(meta["openai/visibility"], name).toBeUndefined();
      expect(meta["openai/widgetAccessible"], name).toBe(true);
    }
    // The assistant's tools stay visible (no visibility = model and app).
    for (const name of ["note_comment_get", "note_comment_apply", "note_comment_decline"]) {
      expect((byName[name]!._meta as { ui?: unknown } | undefined)?.ui, name).toBeUndefined();
    }

    const made = (await client.callTool({ name: "create_note", arguments: { title: "Pitch", markdown: "Intro line.\n\nPrice is ten." } })) as unknown as {
      structuredContent: { preview: { noteId: string; html: string; canComment: boolean; version: string } };
    };
    const preview = made.structuredContent.preview;
    expect(preview.canComment).toBe(true);
    const anchor = /data-b="([^"]+)"><p>Price/.exec(preview.html)![1]!;

    const created = (await client.callTool({
      name: "note_comment_create",
      arguments: { noteId: preview.noteId, comments: [{ anchors: [anchor], quote: "ten", body: "Make it twelve" }] },
    })) as unknown as { structuredContent: { comments: { id: string; status: string }[] } };
    const id = created.structuredContent.comments[0]!.id;
    expect(id).toMatch(/^cmt_/);

    const got = (await call(client, "note_comment_get", { ids: [id] })).json;
    expect(got.comments[0]).toMatchObject({ id, request: "Make it twelve", markdown: "Price is ten." });
    expect((await call(client, "note_comment_apply", { id, markdown: "Price is twelve." })).json.comment.status).toBe("done");

    const status = (await client.callTool({
      name: "note_comment_status",
      arguments: { noteId: preview.noteId, ids: [id], since: preview.version },
    })) as unknown as { structuredContent: { comments: { status: string }[]; html?: string } };
    expect(status.structuredContent.comments[0]!.status).toBe("done");
    expect(status.structuredContent.html).toContain("Price is twelve.");
    expect(status.structuredContent.html).toContain("Intro line.");
    await client.close();
  });

  it("speaks of stacks and projects: create_stack, create_project (a folder), project params", async () => {
    const client = await connect(await tokenFor(alice.id));
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.create_notebook!.description).toMatch(/^Deprecated alias of create_project/);
    expect(Object.keys(byName.create_note!.inputSchema.properties ?? {})).toEqual(expect.arrayContaining(["project", "notebook"]));

    const folder = (await call(client, "create_project", { name: "Research" })).json;
    expect(folder).toMatchObject({ kind: "project", title: "Research" });
    expect(folder.id).toMatch(/^ntb_/);

    const stack = (await call(client, "create_stack", { title: "Auth", note_markdown: "# Auth\n\nTokens.", canvas_mermaid: "graph TD\n  A-->B", project: "Research" })).json;
    expect(stack).toMatchObject({ kind: "stack", title: "Auth" });
    expect(stack.id).toMatch(/^stk_/);

    const note = (await call(client, "create_note", { title: "Reading list", markdown: "- one", project: folder.id })).json;
    expect(note.kind).toBe("note");

    const inside = (await call(client, "list_items", { project: "Research" })).json;
    expect(inside.map((i: { kind: string; id: string }) => [i.kind, i.id]).sort()).toEqual([["note", note.id], ["stack", stack.id]].sort());
    expect((await call(client, "list_items", { project: "Research", kind: "stack" })).json.map((i: { id: string }) => i.id)).toEqual([stack.id]);
    expect((await call(client, "list_items", { kind: "project" })).json.map((i: { id: string }) => i.id)).toEqual([folder.id]);
    // Old names still work: kind "notebook" and the notebook param.
    expect((await call(client, "list_items", { kind: "notebook" })).json.map((i: { kind: string }) => i.kind)).toEqual(["project"]);
    expect((await call(client, "list_items", { notebook: folder.id, kind: "note" })).json.map((i: { id: string }) => i.id)).toEqual([note.id]);

    const fetchedFolder = (await call(client, "fetch", { id: folder.id })).json;
    expect(fetchedFolder.metadata.kind).toBe("project");
    expect(fetchedFolder.text).toContain('Project "Research" holds 2 item(s)');
    expect(fetchedFolder.text).toContain(`- stack ${stack.id}: Auth`);
    const fetchedStack = (await call(client, "fetch", { id: stack.id })).json;
    expect(fetchedStack.metadata.kind).toBe("stack");
    expect(fetchedStack.text).toContain('Stack "Auth"');
    expect(fetchedStack.text).toContain("Tokens.");

    const found = (await call(client, "search", { query: "auth" })).json;
    expect(found.results.find((r: { id: string }) => r.id === stack.id).title).toBe("Auth (stack)");

    // move: project is the name, notebook the old one, null takes it out.
    expect((await call(client, "move", { id: note.id, project: null })).json.projectId).toBeNull();
    expect((await call(client, "move", { id: note.id, notebook: "Research" })).json.projectId).toBe(folder.id);
    expect((await call(client, "move", { id: note.id })).isError).toBe(true);
    const nested = await call(client, "move", { id: folder.id, project: "Research" });
    expect(nested.isError).toBe(true);
    expect(nested.json.message).toBe("Projects can't go inside projects.");

    const missing = await call(client, "create_note", { title: "x", project: "Nope" });
    expect(missing.json.message).toMatch(/No project named "Nope"/);
    await client.close();
  });

  it("makes folders inside a project and puts items in them by id or path", async () => {
    const client = await connect(await tokenFor(alice.id));
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const name of ["create_folder", "rename_folder", "delete_folder"]) expect(byName[name], name).toBeTruthy();
    expect(byName.delete_folder!.annotations?.destructiveHint).toBe(true);
    for (const name of ["create_note", "create_canvas", "create_stack", "create_deck", "move", "list_items"])
      expect(Object.keys(byName[name]!.inputSchema.properties ?? {}), name).toContain("folder");

    const project = (await call(client, "create_project", { name: "Course" })).json;
    const q1 = (await call(client, "create_folder", { project: "Course", name: "Q1" })).json;
    expect(q1).toMatchObject({ kind: "folder", name: "Q1", projectId: project.id, parentId: null, path: "Q1" });
    expect(q1.id).toMatch(/^fld_/);
    expect(q1.url).toContain(`/project/${project.id}?folder=${q1.id}`);
    const research = (await call(client, "create_folder", { project: project.id, name: "Research", parent: "Q1" })).json;
    expect(research).toMatchObject({ parentId: q1.id, path: "Q1/Research" });

    // By path (with the project), by id alone (which picks the project), and "/" for the top level.
    const note = (await call(client, "create_note", { title: "Plan", markdown: "Steps.", project: "Course", folder: "q1/research" })).json;
    expect(note).toMatchObject({ projectId: project.id, folderId: research.id });
    const canvas = (await call(client, "create_canvas", { title: "Map", mermaid: "graph TD\n  A-->B", folder: q1.id })).json;
    expect(canvas).toMatchObject({ projectId: project.id, folderId: q1.id });
    const stack = (await call(client, "create_stack", { title: "Auth", project: "Course", folder: "Q1" })).json;
    expect(stack).toMatchObject({ projectId: project.id, folderId: q1.id });
    const deck = (await call(client, "create_deck", { title: "Slides", markdown: "# One", project: "Course", folder: "/" })).json;
    expect(deck).toMatchObject({ projectId: project.id, folderId: null });

    const noProject = await call(client, "create_note", { title: "x", folder: "Q1" });
    expect(noProject.isError).toBe(true);
    expect(noProject.json.message).toMatch(/needs its project/);
    const wrongPath = await call(client, "create_note", { title: "x", project: "Course", folder: "Q1/Nope" });
    expect(wrongPath.json.message).toMatch(/No folder named "Nope" in "Q1"/);

    // fetch shows the tree; list_items filters by folder.
    const tree = (await call(client, "fetch", { id: project.id })).json.text;
    expect(tree).toContain("holds 4 item(s) in 2 folder(s)");
    expect(tree).toContain(`- folder ${q1.id}: Q1/\n  - folder ${research.id}: Research/\n    - note ${note.id}: Plan`);
    expect(tree).toContain(`\n- deck ${deck.id}: Slides`);
    const inQ1 = (await call(client, "list_items", { project: "Course", folder: "Q1" })).json;
    expect(inQ1.map((i: { id: string }) => i.id).sort()).toEqual([canvas.id, stack.id].sort());
    expect((await call(client, "list_items", { folder: research.id })).json.map((i: { id: string }) => i.id)).toEqual([note.id]);
    expect((await call(client, "list_items", { project: "Course", folder: "/" })).json.map((i: { id: string }) => i.id)).toEqual([deck.id]);

    // move: a path alone means a folder of the item's own project; "/" is its top level.
    expect((await call(client, "move", { id: deck.id, folder: "Q1/Research" })).json).toMatchObject({ projectId: project.id, folderId: research.id });
    expect((await call(client, "move", { id: deck.id, folder: "/" })).json).toMatchObject({ projectId: project.id, folderId: null });
    expect((await call(client, "move", { id: note.id, project: null })).json).toMatchObject({ projectId: null, folderId: null });
    expect((await call(client, "move", { id: note.id, folder: "Q1" })).json.message).toMatch(/isn't in a project yet/);
    expect((await call(client, "move", { id: note.id, folder: q1.id })).json).toMatchObject({ projectId: project.id, folderId: q1.id });

    // Folders move, rename and delete (what's inside moves up a level).
    expect((await call(client, "move", { id: research.id, folder: "/" })).json).toMatchObject({ parentId: null, path: "Research" });
    expect((await call(client, "move", { id: q1.id, folder: "Research" })).json).toMatchObject({ parentId: research.id, path: "Research/Q1" });
    expect((await call(client, "move", { id: research.id, folder: "Research/Q1" })).json.message).toMatch(/can't go inside itself/);
    expect((await call(client, "rename_folder", { project: "Course", folder: "Research/Q1", name: "Spring" })).json.path).toBe("Research/Spring");
    expect((await call(client, "rename", { id: research.id, name: "Notes" })).json.name).toBe("Notes");
    const gone = (await call(client, "delete_folder", { folder: q1.id })).json;
    expect(gone).toMatchObject({ id: q1.id, deleted: true });
    const after = await h.projects.getContents(project.id, alice.id);
    expect(after.folders.map((f) => f.id)).toEqual([research.id]);
    expect(after.canvases[0]!.folderId).toBe(research.id);
    expect(after.notes.map((n) => n.folderId)).toEqual([research.id]);

    // Folders follow the project's access: a stranger learns nothing, a viewer can read but not change them.
    const other = await connect(await tokenFor(bob.id));
    const stranger = await call(other, "create_folder", { project: project.id, name: "Mine" });
    expect(stranger.isError).toBe(true);
    expect(stranger.json.message).toBe("Resource not found.");
    expect((await call(other, "list_items", { folder: research.id })).isError).toBe(true);
    await h.shares.add({ resourceKind: "project", resourceId: project.id, email: bob.email, role: "viewer" }, alice);
    expect((await call(other, "list_items", { folder: research.id })).json.map((i: { id: string }) => i.id).sort()).toEqual(
      [canvas.id, note.id, stack.id].sort(),
    );
    expect((await call(other, "rename_folder", { folder: research.id, name: "Bob's" })).isError).toBe(true);
    expect((await call(other, "delete", { id: research.id })).isError).toBe(true);
    expect((await h.folders.list(project.id, alice.id)).map((f) => f.name)).toEqual(["Notes"]);
    await other.close();
    await client.close();
  });

  it("keeps the old create_project (a stack), create_split and create_notebook working", async () => {
    const client = await connect(await tokenFor(alice.id));
    const nb = (await call(client, "create_notebook", { name: "Old" })).json;
    expect(nb.kind).toBe("project");
    expect(nb.id).toMatch(/^ntb_/);

    // The old shape: title + note/canvas content (+ notebook) still makes a stack.
    const old = (await call(client, "create_project", { title: "Flow", note_markdown: "Steps.", canvas_mermaid: "graph LR\n  A-->B", view: "canvas", notebook: "Old" })).json;
    expect(old).toMatchObject({ kind: "stack", title: "Flow" });
    expect(old.id).toMatch(/^stk_/);
    expect(old.deprecation).toMatch(/create_stack/);
    expect((await call(client, "fetch", { id: old.id })).json.text).toContain("Steps.");
    expect((await call(client, "list_items", { project: nb.id })).json.map((i: { id: string }) => i.id)).toEqual([old.id]);

    // A title alone was a (blank) stack too.
    const bare = (await call(client, "create_project", { title: "Blank" })).json;
    expect(bare.kind).toBe("stack");
    expect(bare.id).toMatch(/^stk_/);

    // create_split is the deprecated name of create_stack.
    const viaSplit = (await call(client, "create_split", { title: "Old name", note_markdown: "Hi." })).json;
    expect(viaSplit).toMatchObject({ kind: "stack", title: "Old name" });
    expect(viaSplit.id).toMatch(/^stk_/);
    expect((await call(client, "list_items", { kind: "split" })).json.map((i: { kind: string }) => i.kind)).toContain("stack");

    // A name alone makes a folder; nothing at all is an error.
    expect((await call(client, "create_project", { name: "New" })).json.id).toMatch(/^ntb_/);
    expect((await call(client, "create_project", {})).isError).toBe(true);
    await client.close();
  });

  it("publishes only on request and returns the public link", async () => {
    const client = await connect(await tokenFor(alice.id));
    const note = (await call(client, "create_note", { title: "Launch post", markdown: "Hello" })).json;
    const pub = (await call(client, "publish", { id: note.id })).json;
    expect(pub.published).toBe(true);
    expect(pub.publicUrl).toContain("/pub/");
    const unpub = (await call(client, "publish", { id: note.id, published: false })).json;
    expect(unpub.publicUrl).toBeNull();
    await client.close();
  });
});

async function firstWorkspace(userId: string) {
  const rows = await new WorkspaceMembersRepository(h.db).listForUser(userId);
  return rows[0]!.workspaceId;
}
