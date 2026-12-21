import { ComposeAiService } from "../../../service/compose-ai.service";
import { VideosService } from "../../../service/videos.service";
import { All, Controller, Logger, Req, Res } from "@nestjs/common";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { ActivityService } from "../../../common/activity.service";
import { apiBase } from "../../../common/api-base";
import { SkipResponseInterceptor } from "../../../common/interceptor/skip-response-interceptor.decorator";
import { forModel, kindFromLabel, McpToolsService, KIND_LABEL, type Actor } from "../../../service/mcp-tools.service";
import { NoteCommentsService } from "../../../service/note-comments.service";
import { PREVIEW_MIME, PREVIEW_URI, previewHtml } from "../../../mcp/preview-view";
import { mcpResource, OAuthService } from "../../../service/oauth.service";
import { VERSION_INFO } from "./mcp-version";
import { DIAGRAM_SYNTAX } from "../../../service/lib/diagram-syntax";

const INSTRUCTIONS = `Octonote holds the user's notes (markdown documents), canvases (diagrams), stacks (one note + one canvas side by side), decks (slides) and projects (folders that hold all of these). Inside a project, folders (up to 10 levels deep) organise its items.
- Write notes in markdown: headings, lists, checklists, tables, code, quotes, images by URL, $inline math$, $$display math$$ and \`\`\`mermaid blocks.
- Notes can embed live interactive blocks: explorable widgets with sliders and charts, infographics, flashcards, practice questions, quizzes, mind maps, matching, animated explainers and sandboxed mini-apps, each as a fence named after its kind holding JSON (\`\`\`quiz, \`\`\`widget…). Call interactive_block_format for the exact format before writing one; use them when doing teaches more than reading.
- Draw canvases in octodraw diagram code (pass \`diagram\`): icons, nested groups, colours and labelled arrows, laid out for you. Call diagram_format once for the syntax. Fall back to a mermaid flowchart or class diagram (\`mermaid\`) only when diagram code can't express it; mermaid becomes plain editable shapes, and \`click Node href "https://…"\` lines make its boxes link somewhere (e.g. code on GitHub).
- Ids carry their kind: pag_ note, cnv_ canvas, stk_ or prj_ stack, ntb_ project, dck_ deck, fld_ folder. Projects can be named by exact name, folders by their path inside the project ("Q1/Research"). (Projects used to be called notebooks, and stacks splits or projects: the ids didn't change.)
- create_stack makes a note + canvas side by side; create_project makes a project; create_folder makes a folder inside one. Put things in a project with \`project\` and in one of its folders with \`folder\` (id, or path with \`project\`). fetch on a project shows its folder tree.
- Folders are only for arranging: sharing and publishing happen on the whole project, and everything in its folders follows it. Deleting a folder moves what's inside up a level.
- Always give the user the link (url, and publicUrl once published).
- Publish, share, change link access or delete ONLY when the user explicitly asked for it.
- Comments from the Octonote card: when the user asks you to apply their Octonote comments (ids look like cmt_…), call note_comment_get with those ids, then for each one call note_comment_apply with markdown that replaces exactly the selected part (keep what you weren't asked to change, keep the note's style), or note_comment_decline with a short reason. Don't use update_note for these. Afterwards reply in one short line; the card already shows the updated note.`;

// Every tool states all three hints (directory reviews check them):
// read-only; creates/edits (additive); overwrites or deletes; reaches beyond
// the workspace (public web, other people).
const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const OVERWRITE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;
const OUTWARD = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;

/** The card may load images from Supabase Storage (canvas snapshots) and scripts from jsdelivr (mermaid, KaTeX). */
function previewUiMeta() {
  const domains = ["https://cdn.jsdelivr.net"];
  try {
    if (process.env.SUPABASE_URL) domains.push(new URL(process.env.SUPABASE_URL).origin);
  } catch {
    /* no storage origin: snapshots just won't load */
  }
  return { ui: { csp: { resourceDomains: domains, connectDomains: [] }, prefersBorder: true } };
}

/**
 * Tools only the card calls: MCP Apps `visibility: ["app"]` hides them from the
 * model and lets the card's iframe call them. ChatGPT reads the same key (it
 * maps its own "openai/visibility" onto it, so that key must not be set to an
 * old string value); "openai/widgetAccessible" is its flag for card calls.
 */
const APP_ONLY = { ui: { visibility: ["app"] }, "openai/widgetAccessible": true } as const;

/** Tools whose result renders as the inline card in MCP Apps hosts. */
// Both forms of the card link, as the official ext-apps helper sets them: hosts
// read either `_meta.ui.resourceUri` or the older flat `ui/resourceUri` key.
const CARD = { ui: { resourceUri: PREVIEW_URI }, "ui/resourceUri": PREVIEW_URI, "openai/outputTemplate": PREVIEW_URI } as const;

const id = z.string().describe("Octonote id: pag_… note, cnv_… canvas, stk_… or prj_… stack, ntb_… project, dck_… deck");
const folderArg = z.string().describe('A folder inside a project: its id (fld_…), or its path ("Q1/Research") together with project');
/** Where to put a new item: `project` (or its old name `notebook`), and maybe one of its folders. */
const placement = {
  project: z.string().optional().describe("Put it in this project: id (ntb_…) or exact name"),
  folder: folderArg.optional().describe('Put it in this folder of the project: id (fld_…), or path ("Q1/Research") with project'),
  notebook: z.string().optional().describe("Deprecated alias of project"),
};
const folderOf = (a: { project?: string; notebook?: string }) => a.project ?? a.notebook;
/** The arguments of a stack: create_stack's (and create_split's), and the old create_project's. */
const stackFields = {
  note_markdown: z.string().optional().describe("The stack's note, in markdown"),
  canvas_diagram: z.string().optional().describe("The stack's canvas in octodraw diagram code (preferred; see diagram_format)"),
  canvas_mermaid: z.string().optional().describe("Fallback: mermaid flowchart or class diagram"),
  view: z.enum(["notes", "canvas", "split"]).optional().describe("What readers see first (default split)"),
};

/**
 * The MCP server for assistant apps (Claude.ai, ChatGPT, Gemini CLI):
 * Streamable HTTP, stateless (a fresh server per request), JSON responses.
 * Callers present an OAuth access token issued for this exact resource;
 * without one they get 401 + where to sign in (RFC 9728).
 */
@Controller("mcp")
export class McpController {
  private readonly logger = new Logger(McpController.name);

  constructor(
    private readonly oauth: OAuthService,
    private readonly tools: McpToolsService,
    private readonly activity: ActivityService,
    private readonly comments: NoteCommentsService,
    private readonly interactive: ComposeAiService,
    private readonly videos: VideosService,
  ) {}

  @All()
  @SkipResponseInterceptor()
  async handle(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    const base = apiBase(req.headers);
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
    const found = token ? await this.oauth.verifyAccessToken(token, mcpResource(base)) : null;
    if (!found) {
      const challenge = [
        `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`,
        ...(token ? [`error="invalid_token"`, `error_description="The access token is invalid or expired."`] : []),
      ].join(", ");
      return reply
        .status(401)
        .header("www-authenticate", challenge)
        .send({ error: token ? "invalid_token" : "unauthorized", error_description: "Sign in to Octonote to use this server." });
    }
    if (req.method !== "POST") {
      // Stateless server: no standalone SSE stream (GET) and no sessions to end (DELETE).
      return reply.status(405).header("allow", "POST").send({ error: "method_not_allowed" });
    }

    void this.activity.record(found.user.id, "mcp");
    this.logCall(req.body, found.clientName);
    const actor: Actor = { id: found.user.id, email: found.user.email, name: found.user.name };
    const server = this.server(actor);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.hijack();
    reply.raw.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req.raw, reply.raw, req.body);
    } catch (err) {
      this.logger.error(err);
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(500, { "content-type": "application/json" });
        reply.raw.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null }));
      }
    }
  }

  /**
   * Which MCP methods each client calls, and whether it says it renders MCP
   * Apps cards — to see how hosts use the inline card. Method names, client
   * name and capability flags only: never arguments, content or tokens.
   */
  private logCall(body: unknown, app: string) {
    const msgs = (Array.isArray(body) ? body : [body]) as { method?: unknown; params?: Record<string, unknown> }[];
    for (const m of msgs) {
      if (typeof m?.method !== "string") continue;
      if (m.method === "initialize") {
        const caps = (m.params?.capabilities ?? {}) as { extensions?: Record<string, unknown> };
        const client = (m.params?.clientInfo ?? {}) as { name?: string; version?: string };
        const ui = caps.extensions?.["io.modelcontextprotocol/ui"];
        this.logger.log(
          `mcp initialize app=${app} client=${client.name ?? "?"}/${client.version ?? "?"} ui=${ui ? JSON.stringify(ui) : "none"} extensions=${Object.keys(caps.extensions ?? {}).join(",") || "none"}`,
        );
      } else {
        const params = m.params as { name?: unknown; uri?: unknown } | undefined;
        const target = typeof params?.name === "string" ? ` ${params.name}` : typeof params?.uri === "string" ? ` ${params.uri}` : "";
        this.logger.log(`mcp ${m.method}${target} app=${app}`);
      }
    }
  }

  /** One server per request, with every tool bound to the signed-in person. */
  private server(actor: Actor) {
    const server = new McpServer(VERSION_INFO, { instructions: INSTRUCTIONS });
    // The SDK's registerTool generics send tsc out of memory with zod 3 shapes;
    // this keeps argument types without them.
    const tool = <S extends z.ZodRawShape>(
      name: string,
      config: {
        title: string;
        description: string;
        inputSchema: S;
        annotations: Record<string, boolean>;
        _meta?: Record<string, unknown>;
      },
      handler: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>,
    ) =>
      (server.registerTool.bind(server) as unknown as (n: string, c: unknown, h: unknown) => void)(
        name,
        { ...config, annotations: { title: config.title, ...config.annotations } },
        handler,
      );
    const t = this.tools;
    server.registerResource(
      "octonote-preview",
      PREVIEW_URI,
      { title: "Octonote card", description: "Shows a note, canvas, stack, project or deck inline.", mimeType: PREVIEW_MIME, _meta: previewUiMeta() },
      async () => ({ contents: [{ uri: PREVIEW_URI, mimeType: PREVIEW_MIME, text: previewHtml(), _meta: previewUiMeta() }] }),
    );
    /** Like run(), plus the item's card data in structuredContent (kept out of the model's context). */
    const runCard = <R>(fn: () => Promise<R>, itemId: (r: R) => string) => async () => {
      try {
        const result = await fn();
        const preview = await t.preview(actor.id, itemId(result)).catch(() => null);
        return {
          content: [{ type: "text" as const, text: JSON.stringify(forModel(result), null, 2) }],
          ...(preview ? { structuredContent: { preview } } : {}),
        };
      } catch (err) {
        return { isError: true, content: [{ type: "text" as const, text: errorText(err) }] };
      }
    };
    /** For the card's own tools: the data also as structuredContent, which the card reads. */
    const runData = (fn: () => Promise<Record<string, unknown>>) => async () => {
      try {
        const result = await fn();
        return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: result };
      } catch (err) {
        return { isError: true, content: [{ type: "text" as const, text: errorText(err) }] };
      }
    };
    const run = (fn: () => Promise<unknown>) => async () => {
      try {
        const result = await fn();
        return { content: [{ type: "text" as const, text: JSON.stringify(forModel(result), null, 2) }] };
      } catch (err) {
        return { isError: true, content: [{ type: "text" as const, text: errorText(err) }] };
      }
    };

    // ChatGPT's connectors look for exactly these two read tools.
    tool(
      "search",
      {
        title: "Search Octonote",
        description: "Find the user's notes, canvases, stacks, projects and decks by title. Returns each match's id, title and link.",
        inputSchema: { query: z.string().describe("Words from the title") },
        annotations: READ,
      },
      async ({ query }) =>
        run(async () => ({
          results: (await t.search(actor.id, query)).map((i) => ({ id: i.id, title: `${i.title} (${KIND_LABEL[i.kind]})`, url: i.url })),
        }))(),
    );
    tool(
      "fetch",
      {
        title: "Open an item",
        description: "Read one item: a note's markdown, a stack's note, a project's contents as a folder tree, a deck's outline, or a canvas summary.",
        inputSchema: { id },
        annotations: READ,
        _meta: CARD,
      },
      async ({ id }) =>
        runCard(
          async () => {
            const item = await t.fetch(actor.id, id);
            return { id: item.id, title: item.title, text: item.text, url: item.url, metadata: { kind: item.kind } };
          },
          (r) => r.id,
        )(),
    );
    tool(
      "list_items",
      {
        title: "List items",
        description: "List the user's items, newest first; optionally one kind, or the contents of one project or one of its folders (each item carries its folderId).",
        inputSchema: {
          kind: z
            .enum(["note", "canvas", "stack", "project", "deck", "split", "notebook", "presentation"])
            .optional()
            .describe("stack: note + canvas side by side; project: a folder; deck: slides (split, notebook and presentation are their old names)"),
          project: z.string().optional().describe("Only items in this project (id or exact name)"),
          folder: folderArg.optional().describe('Only items directly in this folder of the project: id (fld_…), or path with project ("/" is the top level)'),
          notebook: z.string().optional().describe("Deprecated alias of project"),
        },
        annotations: READ,
      },
      async (args) =>
        run(() =>
          t.list(actor.id, {
            ...(args.kind ? { kind: kindFromLabel(args.kind) } : {}),
            ...(folderOf(args) ? { project: folderOf(args) } : {}),
            ...(args.folder ? { folder: args.folder } : {}),
          }),
        )(),
    );

    tool(
      "interactive_block_format",
      {
        title: "Interactive block format",
        description:
          "How to write an interactive block (widget, infographic, flashcards, mcq, quiz, mindmap, matching, scene, custom) into a note: when to use it, an example fence and its JSON Schema. Without a kind, lists the kinds.",
        inputSchema: { kind: z.enum(["widget", "infographic", "flashcards", "mcq", "quiz", "mindmap", "matching", "scene", "custom"]).optional() },
        annotations: READ,
      },
      async (args) => run(() => this.interactive.format(args.kind))(),
    );
    tool(
      "diagram_format",
      {
        title: "Diagram format",
        description:
          "The octodraw diagram language that create_canvas, redraw_canvas and create_stack draw with (as `diagram`, or `canvas_diagram`): nodes with icons, nested groups, colours, labelled arrows, direction. Read it before drawing a canvas.",
        inputSchema: {},
        annotations: READ,
      },
      async () => run(async () => ({ syntax: DIAGRAM_SYNTAX }))(),
    );
    tool(
      "create_video",
      {
        title: "Make an explainer video",
        description:
          "Start a 1-2 minute animated explainer video (Manim) of a concept, made by AI in a few minutes (Pro). Returns a ```video fence: put it in a note right away; the note shows progress and plays the video when it's ready.",
        inputSchema: {
          concept: z.string().min(3).max(1000).describe("What the video should explain, e.g. Why the area of a circle is pi r squared"),
          orientation: z.enum(["landscape", "portrait"]).default("landscape"),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      },
      async (args) =>
        run(async () => {
          const video = await this.videos.create(actor.id, { workspaceId: await t.workspaceId(actor.id), concept: args.concept, orientation: args.orientation });
          return { id: video.id, status: video.status, fence: "```video\n" + JSON.stringify({ videoId: video.id }) + "\n```", next: "Add the fence to a note (create_note or update_note). Check progress with video_status." };
        })(),
    );
    tool(
      "video_status",
      {
        title: "Explainer video status",
        description: "Where a video from create_video is: queued, storyboard, code, render (with scenes done), join, done (with its URL and chapters) or failed.",
        inputSchema: { id: z.string().regex(/^vid_[0-9a-f-]{36}$/) },
        annotations: READ,
      },
      async (args) => run(() => this.videos.get(args.id))(),
    );
    tool(
      "create_note",
      {
        title: "Create a note",
        description: "Create a note from markdown (math, mermaid, code and tables work). Returns its link.",
        inputSchema: { title: z.string(), markdown: z.string().optional(), ...placement },
        annotations: WRITE,
        _meta: CARD,
      },
      async (args) => runCard(() => t.createNote(actor.id, { title: args.title, markdown: args.markdown, project: folderOf(args), folder: args.folder }), (r) => r.id)(),
    );
    tool(
      "update_note",
      {
        title: "Update a note",
        description: "Replace a note's content with markdown, or append markdown to the end.",
        inputSchema: {
          id,
          markdown: z.string(),
          mode: z.enum(["replace", "append"]).default("replace"),
          title: z.string().optional().describe("New title (replace mode only)"),
        },
        annotations: OVERWRITE,
        _meta: CARD,
      },
      async (args) => runCard(() => t.updateNote(actor.id, args), (r) => r.id)(),
    );
    tool(
      "create_canvas",
      {
        title: "Draw a canvas",
        description:
          "Create a canvas. Draw it with `diagram`: octodraw diagram code (see diagram_format), which gives icons, groups and colours. Only when that can't express it, pass `mermaid` instead: a mermaid flowchart (graph/flowchart) or class diagram (classDiagram), drawn as plain editable shapes. Without either, the canvas starts empty.",
        inputSchema: {
          title: z.string(),
          diagram: z.string().optional().describe("octodraw diagram code (preferred)"),
          mermaid: z.string().optional().describe("Fallback: mermaid flowchart or class diagram"),
          ...placement,
        },
        annotations: WRITE,
        _meta: CARD,
      },
      async (args) =>
        runCard(
          () => t.createCanvas(actor.id, { title: args.title, diagram: args.diagram, mermaid: args.mermaid, project: folderOf(args), folder: args.folder }),
          (r) => r.id,
        )(),
    );
    tool(
      "redraw_canvas",
      {
        title: "Redraw a canvas",
        description:
          "Replace a canvas's drawing: with `diagram` (octodraw diagram code, see diagram_format) or, only when that can't express it, `mermaid` (a flowchart or class diagram).",
        inputSchema: {
          id,
          diagram: z.string().optional().describe("octodraw diagram code (preferred)"),
          mermaid: z.string().optional().describe("Fallback: mermaid flowchart or class diagram"),
          title: z.string().optional(),
        },
        annotations: OVERWRITE,
        _meta: CARD,
      },
      async (args) => runCard(() => t.redrawCanvas(actor.id, args), (r) => r.id)(),
    );
    /** A stack from create_stack's (or create_split's, or the old create_project's) arguments. */
    const createStack = (a: {
      title?: string;
      name?: string;
      note_markdown?: string;
      canvas_diagram?: string;
      canvas_mermaid?: string;
      view?: "notes" | "canvas" | "split";
      project?: string;
      folder?: string;
      notebook?: string;
    }) =>
      t.createStack(actor.id, {
        title: a.title ?? a.name ?? "",
        noteMarkdown: a.note_markdown,
        canvasDiagram: a.canvas_diagram,
        canvasMermaid: a.canvas_mermaid,
        view: a.view,
        project: folderOf(a),
        folder: a.folder,
      });
    tool(
      "create_stack",
      {
        title: "Create a stack",
        description: "Create a stack — a note and a canvas side by side — filled in one go.",
        inputSchema: { title: z.string(), ...stackFields, ...placement },
        annotations: WRITE,
        _meta: CARD,
      },
      async (a) => runCard(() => createStack(a), (r) => r.id)(),
    );
    tool(
      "create_split",
      {
        title: "Create a stack (old name)",
        description: "Deprecated alias of create_stack: creates a stack (a note and a canvas side by side).",
        inputSchema: { title: z.string(), ...stackFields, ...placement },
        annotations: WRITE,
        _meta: CARD,
      },
      async (a) => runCard(() => createStack(a), (r) => r.id)(),
    );
    tool(
      "create_project",
      {
        title: "Create a project",
        description:
          "Create a project: a folder for notes, canvases, stacks and decks. Pass `name`. (Before, create_project made a stack: called the old way — with `title` and no `name`, or with note_markdown / canvas_diagram / canvas_mermaid / view / notebook — it still makes a stack, as create_stack does.)",
        inputSchema: {
          name: z.string().optional().describe("The project's name"),
          title: z.string().optional().describe("Old form: the stack's title (use create_stack)"),
          ...stackFields,
          notebook: z.string().optional().describe("Old form: the project (folder) to put the stack in"),
        },
        annotations: WRITE,
        _meta: CARD,
      },
      async (a) => {
        const oldStack =
          (a.title !== undefined && a.name === undefined) ||
          [a.note_markdown, a.canvas_diagram, a.canvas_mermaid, a.view, a.notebook].some((v) => v !== undefined);
        if (oldStack)
          return runCard(
            async () => ({ ...(await createStack(a)), deprecation: "create_project with stack content now means create_stack; create_project makes a project (folder)." }),
            (r) => r.id,
          )();
        return runCard(async () => {
          if (!a.name?.trim()) throw new Error("Give the project a name.");
          return t.createProject(actor.id, { name: a.name });
        }, (r) => r.id)();
      },
    );
    tool(
      "create_deck",
      {
        title: "Create a deck",
        description:
          "Create a deck (slides). Either from a note, stack or project (`from`: its id; the original stays as it is), or from slide markdown: a line of --- between slides, a line of ??? before a slide's presenter notes, and any note block (```quiz, ```widget, ```mermaid, $$maths$$…) on a slide. design \"ai\" (with `from`) lets AI plan the slides and write the notes; it uses the person's AI allowance, so only when they ask for it. Presenting happens in Octonote: give the user the link.",
        inputSchema: {
          title: z.string().optional().describe("Defaults to the source's title"),
          from: z.string().optional().describe("A note (pag_…), stack (stk_… or prj_…) or project (ntb_…) to make it from"),
          markdown: z.string().optional().describe("Slide markdown, when not using `from`"),
          split: z.enum(["heading", "divider"]).optional().describe("With `from`: a new slide at each H1/H2 heading (default) or each --- divider"),
          design: z.enum(["rules", "ai"]).optional().describe("With `from`: ai lets AI design it"),
          ...placement,
        },
        annotations: WRITE,
      },
      async ({ project, notebook, ...args }) => run(() => t.createDeck(actor.id, { ...args, project: project ?? notebook }))(),
    );
    tool(
      "create_notebook",
      {
        title: "Create a project (old name)",
        description: "Deprecated alias of create_project: creates a project (a folder).",
        inputSchema: { name: z.string() },
        annotations: WRITE,
      },
      async (args) => run(() => t.createProject(actor.id, args))(),
    );
    tool(
      "create_folder",
      {
        title: "Create a folder",
        description:
          "Create a folder inside a project, to arrange its notes, canvases, stacks and decks; folders nest up to 10 levels. Sharing and publishing stay on the project. Put items in it with `folder` on create_note, create_canvas, create_stack, create_deck or move.",
        inputSchema: {
          project: z.string().describe("The project: id (ntb_…) or exact name"),
          name: z.string().min(1).max(120),
          parent: folderArg.optional().describe('Inside this folder of the project: id (fld_…) or path ("Q1"); left out, at the top level'),
        },
        annotations: WRITE,
      },
      async (args) => run(() => t.createFolder(actor.id, args))(),
    );
    tool(
      "rename_folder",
      {
        title: "Rename a folder",
        description: "Rename a folder inside a project.",
        inputSchema: {
          folder: folderArg,
          project: z.string().optional().describe("The project, when folder is a path"),
          name: z.string().min(1).max(120),
        },
        annotations: WRITE,
      },
      async (args) => run(() => t.renameFolder(actor.id, args))(),
    );
    tool(
      "delete_folder",
      {
        title: "Delete a folder",
        description:
          "Delete a folder ONLY when the user explicitly asked. Nothing inside is deleted: its items and sub-folders move up a level.",
        inputSchema: {
          folder: folderArg,
          project: z.string().optional().describe("The project, when folder is a path"),
        },
        annotations: OVERWRITE,
      },
      async (args) => run(() => t.deleteFolder(actor.id, args))(),
    );
    tool(
      "rename",
      { title: "Rename", description: "Rename a note, canvas, stack, project, deck or folder (fld_…).", inputSchema: { id, name: z.string() }, annotations: WRITE },
      async (args) => run(() => t.rename(actor.id, args))(),
    );
    tool(
      "move",
      {
        title: "Move",
        description:
          'Move a note, canvas, stack or deck into a project, or out of it (project: null), and/or into one of its folders (folder: id, or path; "/" is the project\'s top level). A folder path without project means a folder of the item\'s own project. Given a folder id (fld_…) as id, moves that folder under `folder` in the same project.',
        inputSchema: {
          id: z.string().describe("Octonote id: pag_… note, cnv_… canvas, stk_… or prj_… stack, dck_… deck, or fld_… folder"),
          project: z.string().nullable().optional().describe("Project id or exact name; null takes it out"),
          folder: folderArg.nullable().optional().describe('Folder of the project: id (fld_…) or path; "/" for its top level'),
          notebook: z.string().nullable().optional().describe("Deprecated alias of project"),
        },
        annotations: WRITE,
      },
      async (args) =>
        run(async () => {
          const target = args.project !== undefined ? args.project : args.notebook;
          if (target === undefined && (args.folder === undefined || args.folder === null))
            throw new Error("Where to? Pass project (id or exact name, or null to take it out) and/or folder.");
          return t.move(actor.id, { id: args.id, project: target, folder: args.folder });
        })(),
    );

    tool(
      "publish",
      {
        title: "Publish to the web",
        description:
          "Make an item a public, read-only web page and return its publicUrl, or unpublish it. Publishing a project publishes everything in it. A canvas figure (fig_…) can be published by itself; its canvas stays private.",
        inputSchema: { id, published: z.boolean().default(true).describe("false unpublishes") },
        annotations: OUTWARD,
        _meta: CARD,
      },
      async (args) => runCard(() => t.setPublished(actor.id, args), (r) => r.id)(),
    );
    tool(
      "share",
      {
        title: "Share with a person",
        description: "Give a person viewer or editor access by email; they receive an invitation email.",
        inputSchema: { id, email: z.string().email(), role: z.enum(["viewer", "editor"]).default("viewer") },
        annotations: OUTWARD,
      },
      async (args) => run(() => t.share(actor, args))(),
    );
    tool(
      "set_link_access",
      {
        title: "Set link access",
        description: "Set whether anyone with the link can view or edit an item, or turn link access off.",
        inputSchema: { id, access: z.enum(["off", "view", "edit"]) },
        annotations: OUTWARD,
      },
      async (args) => run(() => t.setLinkAccess(actor.id, args))(),
    );
    tool(
      "delete",
      {
        title: "Delete",
        description: "Delete a note, canvas, stack, project, deck or folder (fld_…). Deleting a project moves its items to the top level; deleting a folder moves what's in it up a level.",
        inputSchema: { id },
        annotations: OVERWRITE,
      },
      async (args) => run(() => t.remove(actor.id, args))(),
    );

    // --- Comments from the card: the card saves and watches them, the assistant does them.
    const c = this.comments;
    const commentId = z.string().describe("Comment id (cmt_…)");
    tool(
      "note_comment_create",
      {
        title: "Save comments (card)",
        description: "Used by the Octonote card: saves comments on selected parts of a note.",
        inputSchema: {
          noteId: z.string(),
          comments: z
            .array(z.object({ anchors: z.array(z.string()).min(1).max(200), quote: z.string().max(500).optional(), body: z.string().min(1).max(1000) }))
            .min(1)
            .max(20),
        },
        annotations: WRITE,
        _meta: APP_ONLY,
      },
      async ({ noteId, comments }) => runData(async () => ({ comments: await c.create(actor.id, noteId, comments) }))(),
    );
    tool(
      "note_comment_status",
      {
        title: "Comment status (card)",
        description: "Used by the Octonote card: the state of its comments, and the note's HTML when it changed.",
        inputSchema: { noteId: z.string(), ids: z.array(z.string()).max(50).optional(), since: z.string().nullable().optional() },
        annotations: READ,
        _meta: APP_ONLY,
      },
      async ({ noteId, ids, since }) =>
        runData(async () => {
          const out = await c.status(actor.id, noteId, { ids, since });
          // A changed note comes back drawn like the card draws it: videos and apps as embeds.
          return out.html === undefined ? { ...out } : { ...out, ...(await t.noteHtml(actor.id, noteId)) };
        })(),
    );
    tool(
      "note_embed",
      {
        title: "Run an app in a note (card)",
        description: "Used by the Octonote card: one custom app from a note, to run in its sandbox when the reader presses Run.",
        inputSchema: { noteId: z.string(), blockId: z.string().max(80) },
        annotations: READ,
        _meta: APP_ONLY,
      },
      async ({ noteId, blockId }) => runData(async () => ({ ...(await t.embed(actor.id, noteId, blockId)) }))(),
    );
    tool(
      "note_comment_retry",
      {
        title: "Retry a comment (card)",
        description: "Used by the Octonote card: reopens a failed or declined comment.",
        inputSchema: { id: commentId },
        annotations: WRITE,
        _meta: APP_ONLY,
      },
      async ({ id }) => runData(async () => ({ comment: await c.retry(actor.id, id) }))(),
    );
    tool(
      "note_comment_cancel",
      {
        title: "Cancel a comment (card)",
        description: "Used by the Octonote card: withdraws a comment that isn't done yet.",
        inputSchema: { id: commentId },
        annotations: WRITE,
        _meta: APP_ONLY,
      },
      async ({ id }) => runData(async () => ({ comment: await c.cancel(actor.id, id) }))(),
    );
    tool(
      "note_comment_get",
      {
        title: "Read note comments",
        description:
          "Read comments the user left on parts of an Octonote note: what they asked for, the exact text they selected, its section, and the selected part as markdown (the neighbouring blocks too, for context). Give the comment ids from the user's message, or a note id for all its open comments. Then apply or decline each one.",
        inputSchema: { ids: z.array(commentId).max(20).optional(), noteId: z.string().optional() },
        annotations: WRITE,
      },
      async ({ ids, noteId }) => run(async () => ({ comments: await c.get(actor.id, { ids, noteId }) }))(),
    );
    tool(
      "note_comment_apply",
      {
        title: "Apply a note comment",
        description:
          "Do what a comment asked: replace exactly the selected part of the note (the markdown note_comment_get returned) with new markdown. Return the whole replacement for that part, changed as asked; empty markdown removes it. The rest of the note is untouched.",
        inputSchema: { id: commentId, markdown: z.string().describe("The new markdown for the selected part") },
        annotations: OVERWRITE,
      },
      async ({ id, markdown }) => run(async () => ({ comment: await c.apply(actor.id, id, markdown) }))(),
    );
    tool(
      "note_comment_decline",
      {
        title: "Decline a note comment",
        description: "Don't make a comment's change (unclear, unsafe or impossible) and tell the user why in one sentence.",
        inputSchema: { id: commentId, reason: z.string().max(500) },
        annotations: WRITE,
      },
      async ({ id, reason }) => run(async () => ({ comment: await c.decline(actor.id, id, reason) }))(),
    );
    return server;
  }
}

/** A service error's message (plan limits, permissions, bad mermaid) is what the assistant should relay. */
function errorText(err: unknown): string {
  const e = err as { getResponse?: () => unknown; message?: string };
  const body = e.getResponse?.() as { code?: string; message?: string; extra?: { line?: number } } | undefined;
  if (body && typeof body === "object" && body.message) {
    return JSON.stringify({ error: body.code ?? "ERROR", message: body.message, ...(body.extra?.line ? { line: body.extra.line } : {}) });
  }
  return JSON.stringify({ error: "ERROR", message: e.message ?? "Something went wrong." });
}
