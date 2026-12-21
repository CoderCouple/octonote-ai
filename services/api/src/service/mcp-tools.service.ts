/**
 * What assistant apps can do in Octonote through the MCP server — the CLI's
 * commands as plain methods. Every call acts as the signed-in person and goes
 * through the normal services, so permissions, plan limits and the audit log
 * apply exactly as in the app. Kept free of MCP types so it can be tested
 * with the integration harness.
 */
import { randomBytes } from "node:crypto";
import { Injectable, Optional } from "@nestjs/common";
import { noteDocumentToAnchoredHtml } from "@octonote/content/server";
import { BadRequest, NotFound } from "../common/error/error-factory";
import { WorkspaceMembersRepository } from "../db/repository/workspace-members.repository";
import type { ResourceKind } from "../model/sharing.model";
import { CanvasDiagramService } from "./canvas-diagram.service";
import { CanvasesService } from "./canvases.service";
import { buildFolderTree, figureApiId, type FolderTreeNode } from "@octonote/shared";
import { FiguresService } from "./figures.service";
import { FoldersService } from "./folders.service";
import type { Folder } from "../model/folder.model";
import { canvasOutline, type CanvasOutline } from "./lib/canvas-outline";
import { resourceUrl } from "./lib/resource-url";
import { ProjectsService } from "./projects.service";
import { NoteMarkdownService } from "./note-markdown.service";
import { PagesService } from "./pages.service";
import { StacksService } from "./stacks.service";
import { SharesService } from "./shares.service";
import { SharingSettingsService } from "./sharing-settings.service";
import { DecksService } from "./decks.service";
import { VideosService } from "./videos.service";

type Compose = typeof import("@octonote/compose");
// An ES module, loaded with Node's require(esm) once TypeScript turns import() into require().
const loadCompose = (): Promise<Compose> => import("@octonote/compose");

export interface Actor {
  id: string;
  email?: string;
  name?: string;
}

export interface ItemRef {
  kind: "note" | "canvas" | "stack" | "project" | "deck";
  id: string;
  title: string;
  url: string;
  projectId?: string | null;
  /** The folder of its project it sits in (null at the project's top level). */
  folderId?: string | null;
  updatedAt?: string;
}

/** A folder inside a project, as tools return it. */
export interface FolderRef {
  kind: "folder";
  id: string;
  name: string;
  projectId: string;
  parentId: string | null;
  /** Its path inside the project, e.g. "Q1/Research". */
  path: string;
  /** The project page opened at this folder. */
  url: string;
}

/** Where an item goes: a project, and maybe one of its folders. */
interface Placement {
  projectId?: string;
  folderId?: string;
}

/** Kind by id prefix. Stacks made before 2026-12-20 have prj_ ids, newer ones stk_. */
const KIND_BY_PREFIX: Record<string, ResourceKind> = { pag: "page", cnv: "canvas", stk: "stack", prj: "stack", ntb: "project", dck: "deck" };
const KIND_NAME: Record<ResourceKind, ItemRef["kind"]> = { page: "note", canvas: "canvas", stack: "stack", project: "project", deck: "deck" };
const VIEWS = { notes: "notes", canvas: "canvas", split: "split" } as const;

/** What people and assistants call each kind (the same words as ItemRef now). */
export type KindLabel = ItemRef["kind"];
export const KIND_LABEL: Record<ItemRef["kind"], KindLabel> = {
  note: "note",
  canvas: "canvas",
  stack: "stack",
  project: "project",
  deck: "deck",
};

/** A kind an assistant named, including the old words (split, notebook, presentation) → the ItemRef kind. */
export function kindFromLabel(label: string): ItemRef["kind"] | undefined {
  const map: Record<string, ItemRef["kind"]> = {
    note: "note",
    canvas: "canvas",
    stack: "stack",
    split: "stack",
    project: "project",
    notebook: "project",
    deck: "deck",
    presentation: "deck",
  };
  return map[label];
}

/** A tool result as an assistant should read it. Item kinds already use the words people read, so it's returned as is. */
export function forModel<T>(value: T): T {
  return value;
}

/** An interactive block in the card: a video, a custom app in its sandbox, or a tile that opens it in Octonote. */
export type PreviewEmbed =
  | { kind: "video"; title: string; url: string | null; posterUrl: string | null; status: string }
  | {
      kind: "custom";
      title: string;
      description: string;
      /** The note block it lives in: the card loads the app with note_embed when the reader presses Run. */
      blockId: string;
      height: number;
    }
  | { kind: "block"; type: string; title: string };

/** What the inline card (MCP Apps view) shows for an item. Never sent to the model. */
export interface ItemPreview {
  kind: ItemRef["kind"];
  id: string;
  title: string;
  url: string;
  publicUrl: string | null;
  /**
   * A note's content (or a stack's note) as HTML, each top-level block
   * wrapped in `<div data-b="…">` so the card can anchor comments.
   */
  html?: string;
  /** The note comments go to (a stack's own note for stacks). */
  noteId?: string | null;
  /**
   * Blocks the card draws itself, in note order: the HTML has an empty
   * `<div class="ox-embed" data-e="<index>">` where each goes. Kept out of
   * the HTML so a big custom app doesn't use up the note's size budget.
   */
  embeds?: PreviewEmbed[];
  /** The note's updatedAt: the card's comment poll sends it back to get fresh HTML only on change. */
  version?: string | null;
  /** Whether this person may edit the note, so the card offers comments. */
  canComment?: boolean;
  /** A canvas's (or a stack's canvas's) PNG snapshot. */
  thumbnailUrl?: string | null;
  /** The canvas drawn as vectors, so the card can show it without a snapshot. */
  outline?: CanvasOutline | null;
  /** A project's contents. */
  items?: ItemRef[];
}

/** Notes past this size are cut in the card; the link opens the whole note. */
const PREVIEW_HTML_MAX = 400_000;
const THEME_TOKEN = "__OX_THEME__";

/** Names people know for each interactive kind, for tiles. */
const BLOCK_NAME: Record<string, string> = {
  quiz: "Quiz",
  mcq: "Practice questions",
  flashcards: "Flashcards",
  mindmap: "Mind map",
  matching: "Matching",
  widget: "Interactive widget",
  infographic: "Infographic",
  scene: "Animation",
};

export function kindOf(id: string): ResourceKind {
  const kind = KIND_BY_PREFIX[id.slice(0, 3)];
  if (!kind || id[3] !== "_") {
    throw BadRequest(`"${id}" isn't an Octonote id. Ids look like pag_… (note), cnv_… (canvas), stk_… or prj_… (stack), ntb_… (project), dck_… (deck) or fld_… (folder).`);
  }
  return kind;
}

const ref = (kind: ResourceKind, id: string, title: string, extra: Partial<ItemRef> = {}): ItemRef => ({
  kind: KIND_NAME[kind],
  id,
  title,
  url: resourceUrl(kind, id),
  ...extra,
});

@Injectable()
export class McpToolsService {
  constructor(
    private readonly members: WorkspaceMembersRepository,
    private readonly pages: PagesService,
    private readonly canvases: CanvasesService,
    private readonly stacks: StacksService,
    private readonly projects: ProjectsService,
    private readonly noteMarkdown: NoteMarkdownService,
    private readonly diagrams: CanvasDiagramService,
    private readonly settings: SharingSettingsService,
    private readonly shares: SharesService,
    private readonly figures: FiguresService,
    @Optional() private readonly videos?: VideosService,
    @Optional() private readonly decksService?: DecksService,
    @Optional() private readonly foldersService?: FoldersService,
  ) {}

  /** Folders; absent only in tests that don't wire them. */
  private get folders(): FoldersService {
    if (!this.foldersService) throw BadRequest("Folders aren't available here.");
    return this.foldersService;
  }

  /** Decks; absent only in tests that don't wire them. */
  private get decks(): DecksService {
    if (!this.decksService) throw BadRequest("Decks aren't available here.");
    return this.decksService;
  }

  /**
   * A note's HTML for the card, with each interactive block (video, custom
   * app, quiz…) replaced by a placeholder and described in `embeds`. A
   * custom app's code isn't included (one can be 150 KB); see `embed`.
   */
  private async previewHtml(document: unknown): Promise<{ html: string; embeds: PreviewEmbed[] }> {
    const embeds: PreviewEmbed[] = [];
    const place = (embed: PreviewEmbed) => {
      embeds.push(embed);
      return `<div class="ox-embed" data-e="${embeds.length - 1}"></div>`;
    };
    // The card has no sign-in, so its pictures use short-lived links.
    const html = await noteDocumentToAnchoredHtml(await this.figures.withSignedImages(document), {
      replace: async (block, anchor) => {
        const props = (block.props ?? {}) as Record<string, unknown>;
        if (block.type === "manimVideo") {
          const video = this.videos ? await this.videos.get(String(props.videoId ?? "")).catch(() => null) : null;
          return place({
            kind: "video",
            title: video?.title ?? "Video",
            url: video?.status === "done" ? video.url : null,
            posterUrl: video?.posterUrl ?? null,
            status: video?.status ?? "missing",
          });
        }
        if (block.type !== "interactive") return null;
        const type = String(props.kind ?? "widget");
        let spec: Record<string, unknown> = {};
        try {
          spec = JSON.parse(String(props.spec ?? "{}")) as Record<string, unknown>;
        } catch {
          // Unreadable: still a tile, so the reader knows something is there.
        }
        const title = typeof spec.title === "string" && spec.title.trim() ? spec.title.trim() : (BLOCK_NAME[type] ?? "Interactive block");
        if (type === "custom" && typeof spec.html === "string") {
          const height = Number(spec.height);
          return place({
            kind: "custom",
            title,
            description: typeof spec.description === "string" ? spec.description : "",
            blockId: anchor,
            height: Number.isFinite(height) ? Math.min(Math.max(height, 120), 1400) : 360,
          });
        }
        return place({ kind: "block", type: BLOCK_NAME[type] ?? type, title });
      },
    });
    return { html: html.length > PREVIEW_HTML_MAX ? `${html.slice(0, PREVIEW_HTML_MAX)}<p>…</p>` : html, embeds };
  }

  /** A canvas as the card draws it, figures as their stored pictures. */
  private async outline(canvas: { id: string; document: unknown }, userId: string) {
    const stored = await this.figures.signedImagesForCanvas(canvas.id, userId);
    const raw = (canvas.document as { items?: { id?: unknown; type?: unknown }[] } | null)?.items;
    const images = new Map<string, string>();
    for (const it of Array.isArray(raw) ? raw : []) {
      if (it?.type !== "figure" || typeof it.id !== "string") continue;
      const url = stored.get(figureApiId(canvas.id, it.id));
      if (url) images.set(it.id, url);
    }
    return canvasOutline(canvas.document, images);
  }

  /**
   * The workspace to work in: the one asked for when the person is a member
   * (the in-app chat passes the open one), else their own, as the CLI picks it.
   */
  async workspaceId(userId: string, preferred?: string): Promise<string> {
    const rows = await this.members.listForUser(userId);
    if (preferred) {
      if (rows.some((m) => m.workspaceId === preferred)) return preferred;
      throw NotFound("That workspace isn't one of yours.");
    }
    const pick = rows.find((m) => m.role === "OWNER") ?? rows[0];
    if (!pick) throw NotFound("This account has no workspace yet. Open octonote.ai once to create one.");
    return pick.workspaceId;
  }

  async resolveProject(userId: string, nameOrId: string, workspaceId?: string): Promise<string> {
    if (nameOrId.startsWith("ntb_")) return nameOrId;
    const all = await this.projects.listForWorkspace(await this.workspaceId(userId, workspaceId), userId);
    const exact = all.filter((n) => n.name === nameOrId);
    const loose = exact.length ? exact : all.filter((n) => n.name.toLowerCase() === nameOrId.toLowerCase());
    if (loose.length === 1) return loose[0]!.id;
    if (!loose.length) throw NotFound(`No project named "${nameOrId}". list_items with kind "project" shows them.`);
    throw BadRequest(`More than one project is named "${nameOrId}"; use its id.`);
  }

  /**
   * A folder by id (fld_…) or by its path inside a project ("Q1/Research",
   * names matched exactly, else ignoring case). "/" or "" is the project's
   * top level (folder null). A path needs its project; an id finds its own.
   * Reads go through FoldersService, so only people who can see the project
   * learn anything about its folders.
   */
  async resolveFolder(
    userId: string,
    ref: string,
    project?: string,
    workspaceId?: string,
  ): Promise<{ projectId: string; folder: Folder | null; folders: Folder[] }> {
    const wanted = project ? await this.resolveProject(userId, project, workspaceId) : undefined;
    if (ref.startsWith("fld_")) {
      const folder = await this.folders.get(ref, userId);
      if (wanted && folder.projectId !== wanted) throw BadRequest("That folder is in a different project.");
      return { projectId: folder.projectId, folder, folders: await this.folders.list(folder.projectId, userId) };
    }
    if (!wanted) throw BadRequest(`A folder path ("${ref}") needs its project: pass project too, or use the folder's id (fld_…).`);
    const folders = await this.folders.list(wanted, userId);
    const parts = folderPathParts(ref);
    let parent: Folder | null = null;
    for (const [i, part] of parts.entries()) {
      const siblings = folders.filter((f) => f.parentId === (parent?.id ?? null));
      const exact = siblings.filter((f) => f.name === part);
      const loose = exact.length ? exact : siblings.filter((f) => f.name.toLowerCase() === part.toLowerCase());
      const where = i === 0 ? "at the project's top level" : `in "${parts.slice(0, i).join("/")}"`;
      if (!loose.length) throw NotFound(`No folder named "${part}" ${where}. fetch the project to see its folders.`);
      if (loose.length > 1) throw BadRequest(`More than one folder is named "${part}" ${where}; use its id.`);
      parent = loose[0]!;
    }
    return { projectId: wanted, folder: parent, folders };
  }

  /** The project (and folder) a new item goes in, from `project` and/or `folder`. */
  private async placement(userId: string, input: { project?: string; folder?: string; workspaceId?: string }): Promise<Placement> {
    if (input.folder !== undefined && input.folder !== null) {
      const { projectId, folder } = await this.resolveFolder(userId, input.folder, input.project, input.workspaceId);
      return { projectId, ...(folder ? { folderId: folder.id } : {}) };
    }
    return input.project ? { projectId: await this.resolveProject(userId, input.project, input.workspaceId) } : {};
  }

  private folderRef(folder: Folder, all: Folder[]): FolderRef {
    return {
      kind: "folder",
      id: folder.id,
      name: folder.name,
      projectId: folder.projectId,
      parentId: folder.parentId,
      path: pathOf(folder.id, all),
      url: `${resourceUrl("project", folder.projectId)}?folder=${folder.id}`,
    };
  }

  // --- Folders ---------------------------------------------------------------

  /** A folder in a project, at its top level or inside `parent` (id or path). */
  async createFolder(userId: string, input: { project: string; name: string; parent?: string | null; workspaceId?: string }): Promise<FolderRef> {
    const projectId = await this.resolveProject(userId, input.project, input.workspaceId);
    const parent = input.parent ? (await this.resolveFolder(userId, input.parent, projectId)).folder : null;
    const folder = await this.folders.create(projectId, { name: input.name.slice(0, 120), parentId: parent?.id ?? null }, userId);
    return this.folderRef(folder, await this.folders.list(projectId, userId));
  }

  async renameFolder(userId: string, input: { folder: string; name: string; project?: string }): Promise<FolderRef> {
    const { folder } = await this.resolveFolder(userId, input.folder, input.project);
    if (!folder) throw BadRequest("Name a folder, not the project's top level.");
    const renamed = await this.folders.rename(folder.id, { name: input.name.slice(0, 120) }, userId);
    return this.folderRef(renamed, await this.folders.list(renamed.projectId, userId));
  }

  /** Under another folder of the same project (id or path), or to its top level with "/". */
  async moveFolder(userId: string, input: { folder: string; to: string; project?: string }): Promise<FolderRef> {
    const { projectId, folder } = await this.resolveFolder(userId, input.folder, input.project);
    if (!folder) throw BadRequest("Name a folder, not the project's top level.");
    const parent = (await this.resolveFolder(userId, input.to, projectId)).folder;
    const moved = await this.folders.move(folder.id, { parentId: parent?.id ?? null }, userId);
    return this.folderRef(moved, await this.folders.list(projectId, userId));
  }

  /** Deletes only the folder: what's inside moves up a level. */
  async deleteFolder(userId: string, input: { folder: string; project?: string }) {
    const { folder } = await this.resolveFolder(userId, input.folder, input.project);
    if (!folder) throw BadRequest("Name a folder, not the project's top level.");
    await this.folders.delete(folder.id, userId);
    return {
      id: folder.id,
      deleted: true,
      note: "Its items and sub-folders moved up a level; nothing inside was deleted.",
    };
  }

  // --- Find ------------------------------------------------------------------

  /**
   * The user's items, or one project's (each with its folderId). With
   * `folder` (id or path), only the items directly in that folder ("/" for
   * the project's top level).
   */
  async list(userId: string, opts: { kind?: ItemRef["kind"]; project?: string; folder?: string; workspaceId?: string } = {}): Promise<ItemRef[]> {
    if (opts.project || opts.folder) {
      const where = opts.folder
        ? await this.resolveFolder(userId, opts.folder, opts.project, opts.workspaceId)
        : { projectId: await this.resolveProject(userId, opts.project!, opts.workspaceId), folder: undefined };
      const c = await this.projects.getContents(where.projectId, userId);
      const at = (r: { projectId: string | null; folderId: string | null; updatedAt: Date }) => ({
        projectId: r.projectId,
        folderId: r.folderId,
        updatedAt: r.updatedAt.toISOString(),
      });
      const items = [
        ...c.notes.map((n) => ref("page", n.id, n.title, at(n))),
        ...c.canvases.map((n) => ref("canvas", n.id, n.title, at(n))),
        ...c.stacks.map((p) => ref("stack", p.id, p.name, at(p))),
        ...c.decks.map((d) => ref("deck", d.id, d.title, at(d))),
      ].filter((i) => where.folder === undefined || i.folderId === (where.folder?.id ?? null));
      return opts.kind ? items.filter((i) => i.kind === opts.kind) : items;
    }
    const ws = await this.workspaceId(userId, opts.workspaceId);
    const want = (k: ItemRef["kind"]) => !opts.kind || opts.kind === k;
    const [notes, canvases, stacks, projects, decks] = await Promise.all([
      want("note") ? this.pages.listStandalone(ws, userId) : [],
      want("canvas") ? this.canvases.listStandalone(ws, userId) : [],
      want("stack") ? this.stacks.listForWorkspace(ws, userId) : [],
      want("project") ? this.projects.listForWorkspace(ws, userId) : [],
      want("deck") && this.decksService ? this.decksService.list(ws, userId) : [],
    ]);
    return [
      ...notes.map((n) => ref("page", n.id, n.title, { projectId: n.projectId, updatedAt: n.updatedAt.toISOString() })),
      ...canvases.map((n) => ref("canvas", n.id, n.title, { projectId: n.projectId, updatedAt: n.updatedAt.toISOString() })),
      ...stacks.map((p) => ref("stack", p.id, p.name, { projectId: p.projectId, updatedAt: p.updatedAt.toISOString() })),
      ...projects.map((n) => ref("project", n.id, n.name, { updatedAt: n.updatedAt.toISOString() })),
      ...decks.map((d) => ref("deck", d.id, d.title, { projectId: d.projectId, updatedAt: d.updatedAt.toISOString() })),
    ].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  }

  /**
   * Search titles and, for notes, their text, best matches first. A title hit
   * counts most; words found in a note's text count too, so "notes about
   * osmosis" finds a note that mentions it without the word in its title.
   */
  async search(userId: string, query: string, limit = 20, workspaceId?: string): Promise<ItemRef[]> {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const all = await this.list(userId, { workspaceId });
    if (!words.length) return all.slice(0, limit);
    // Only notes this person can list are read, so access is the same as listing.
    const texts = await this.pages.markdownFor(all.filter((i) => i.kind === "note").map((i) => i.id));
    const scored = all
      .map((item) => {
        const t = item.title.toLowerCase();
        const body = texts.get(item.id)?.toLowerCase() ?? "";
        const hits = words.filter((w) => t.includes(w)).length;
        const inText = words.filter((w) => body.includes(w)).length;
        return { item, score: (hits ? hits * 10 + (t.startsWith(words[0]!) ? 5 : 0) : 0) + inText * 3 };
      })
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((s) => s.item);
  }

  /** One item as text an assistant can read: a note's markdown, a stack's note, a project's (folder's) contents. */
  async fetch(userId: string, id: string): Promise<ItemRef & { text: string }> {
    const kind = kindOf(id);
    if (kind === "page") {
      const n = await this.noteMarkdown.read(id, userId);
      return { ...ref("page", id, n.title), text: n.markdown };
    }
    if (kind === "canvas") {
      const { canvas } = await this.canvases.getOne(id, userId);
      return {
        ...ref("canvas", id, canvas.title),
        text: `Canvas "${canvas.title}": a drawing of shapes and arrows, viewable at its link. Canvases can be redrawn from a mermaid flowchart or class diagram.`,
      };
    }
    if (kind === "stack") {
      const p = await this.stacks.getOne(id, userId);
      const note = p.noteId ? await this.noteMarkdown.read(p.noteId, userId) : null;
      return {
        ...ref("stack", id, p.stack.name),
        text: [
          `Stack "${p.stack.name}": note ${p.noteId ?? "—"} and canvas ${p.canvasId ?? "—"}, side by side.`,
          note ? `\n## Note\n\n${note.markdown}` : "",
        ].join("\n"),
      };
    }
    if (kind === "deck") {
      const { deck } = await this.decks.getOne(id, userId);
      return { ...ref("deck", id, deck.title), text: deckText(deck.title, deck.document) };
    }
    const c = await this.projects.getContents(id, userId);
    const items = [
      ...c.notes.map((n) => ({ line: `note ${n.id}: ${n.title}`, folderId: n.folderId })),
      ...c.canvases.map((n) => ({ line: `canvas ${n.id}: ${n.title}`, folderId: n.folderId })),
      ...c.stacks.map((p) => ({ line: `stack ${p.id}: ${p.name}`, folderId: p.folderId })),
      ...c.decks.map((d) => ({ line: `deck ${d.id}: ${d.title}`, folderId: d.folderId })),
    ];
    const tree = projectTreeText(c.folders, items);
    const folders = c.folders.length ? ` in ${c.folders.length} folder(s)` : "";
    return {
      ...ref("project", id, c.project.name),
      text: `Project "${c.project.name}" holds ${items.length} item(s)${folders}:\n${tree || "(empty)"}`,
    };
  }

  /**
   * One custom app in a note, ready for the card's sandbox: the document with
   * its CSP and bridge ("__OX_THEME__" stands for light or dark) and the
   * secret its messages carry.
   */
  async embed(userId: string, noteId: string, blockId: string): Promise<{ title: string; srcdoc: string; nonce: string; height: number }> {
    const { page } = await this.pages.getOne(noteId, userId);
    const blocks = ((page.document as { blocks?: { id?: string; type?: string; props?: Record<string, unknown> }[] } | null)?.blocks ?? []);
    const block = blocks.find((b, i) => (b.id || `i:${i}`) === blockId);
    if (!block || block.type !== "interactive" || block.props?.kind !== "custom") throw NotFound("That app isn't in this note any more.");
    let spec: { title?: unknown; html?: unknown; height?: unknown } = {};
    try {
      spec = JSON.parse(String(block.props.spec ?? "{}"));
    } catch {
      throw NotFound("That app can't be read.");
    }
    if (typeof spec.html !== "string") throw NotFound("That app can't be read.");
    const compose = await loadCompose();
    const nonce = randomBytes(12).toString("base64url");
    const height = Number(spec.height);
    // Hosts' cards block data: media, so the app's own videos play from storage instead.
    let html = spec.html;
    const origins = new Set<string>();
    if (this.videos) {
      for (const v of compose.customVideos(html)) {
        const url = await this.videos.hostEmbedded(v.base64, v.mime).catch(() => null);
        if (!url) continue;
        html = html.split(`data:${v.mime};base64,${v.base64}`).join(url);
        origins.add(new URL(url).origin);
      }
    }
    let srcdoc = compose.customSrcDoc(html, nonce, THEME_TOKEN as "light");
    if (origins.size) srcdoc = srcdoc.replace("media-src data: blob:", `media-src data: blob: ${[...origins].join(" ")}`);
    return {
      title: typeof spec.title === "string" ? spec.title : "App",
      srcdoc,
      nonce,
      height: Number.isFinite(height) ? Math.min(Math.max(height, 120), 1400) : 360,
    };
  }

  /** A note's card HTML and embeds, for the card's refresh after a comment is applied. */
  async noteHtml(userId: string, noteId: string): Promise<{ html: string; embeds: PreviewEmbed[] }> {
    const { page } = await this.pages.getOne(noteId, userId);
    return this.previewHtml(page.document);
  }

  /** Everything the inline card needs for one item, read with the person's own access. */
  async preview(userId: string, id: string): Promise<ItemPreview> {
    const kind = kindOf(id);
    const publicUrl = await this.settings
      .getPublishState(kind, id, userId)
      .then((s) => (s.published ? s.publicUrl : null))
      .catch(() => null);
    const editable = (role: string) => role === "editor" || role === "owner";
    if (kind === "page") {
      const { page, access } = await this.pages.getOne(id, userId);
      return {
        ...ref(kind, id, page.title),
        publicUrl,
        ...(await this.previewHtml(page.document)),
        noteId: page.id,
        version: page.updatedAt.toISOString(),
        canComment: editable(access.role),
      };
    }
    if (kind === "canvas") {
      const { canvas } = await this.canvases.getOne(id, userId);
      return { ...ref(kind, id, canvas.title), publicUrl, thumbnailUrl: canvas.thumbnailUrl, outline: await this.outline(canvas, userId) };
    }
    if (kind === "stack") {
      const p = await this.stacks.getOne(id, userId);
      const loaded = p.noteId ? await this.pages.getOne(p.noteId, userId) : null;
      const note = loaded?.page ?? null;
      const canvas = p.canvasId ? (await this.canvases.getOne(p.canvasId, userId)).canvas : null;
      return {
        ...ref(kind, id, p.stack.name),
        publicUrl,
        ...(note ? await this.previewHtml(note.document) : { html: "", embeds: [] }),
        noteId: note?.id ?? null,
        version: note?.updatedAt.toISOString() ?? null,
        canComment: loaded ? editable(loaded.access.role) : false,
        thumbnailUrl: canvas?.thumbnailUrl ?? null,
        outline: canvas ? await this.outline(canvas, userId) : null,
      };
    }
    if (kind === "deck") {
      // The card shows a deck as its outline; presenting happens in Octonote.
      const { deck } = await this.decks.getOne(id, userId);
      return { ...ref(kind, id, deck.title), publicUrl, html: deckHtml(deck.document), embeds: [] };
    }
    return { ...ref(kind, id, (await this.projects.getContents(id, userId)).project.name), publicUrl, items: await this.list(userId, { project: id }) };
  }

  // --- Write -----------------------------------------------------------------

  async createNote(userId: string, input: { title: string; markdown?: string; project?: string; folder?: string; workspaceId?: string }) {
    const place = await this.placement(userId, input);
    const page = await this.noteMarkdown.create(
      await this.workspaceId(userId, input.workspaceId),
      { title: input.title.slice(0, 120) || "Untitled", ...place, ...(input.markdown ? { markdown: input.markdown } : {}) },
      userId,
    );
    return ref("page", page.id, page.title, placed(page));
  }

  async updateNote(userId: string, input: { id: string; markdown: string; mode?: "replace" | "append"; title?: string }) {
    if (kindOf(input.id) !== "page") throw BadRequest(`${input.id} isn't a note.`);
    const page =
      input.mode === "append"
        ? await this.noteMarkdown.append(input.id, input.markdown, userId)
        : await this.noteMarkdown.replace(input.id, input.markdown, input.title?.slice(0, 120), userId);
    return ref("page", page.id, page.title);
  }

  async createCanvas(userId: string, input: { title: string; mermaid?: string; diagram?: string; project?: string; folder?: string; workspaceId?: string }) {
    const place = await this.placement(userId, input);
    if (input.diagram?.trim()) {
      const canvas = await this.diagrams.createFromDiagram(
        await this.workspaceId(userId, input.workspaceId),
        { title: input.title.slice(0, 120) || "Untitled canvas", ...place },
        input.diagram,
        userId,
      );
      return ref("canvas", canvas.id, canvas.title, placed(canvas));
    }
    const canvas = await this.diagrams.create(
      await this.workspaceId(userId, input.workspaceId),
      { title: input.title.slice(0, 120) || "Untitled canvas", ...place, ...(input.mermaid ? { mermaid: input.mermaid } : {}) },
      userId,
    );
    return ref("canvas", canvas.id, canvas.title, placed(canvas));
  }

  async redrawCanvas(userId: string, input: { id: string; mermaid?: string; diagram?: string; title?: string }) {
    if (kindOf(input.id) !== "canvas") throw BadRequest(`${input.id} isn't a canvas.`);
    const title = input.title?.slice(0, 120);
    const canvas = input.diagram?.trim()
      ? await this.diagrams.replaceWithDiagram(input.id, input.diagram, title, userId)
      : input.mermaid?.trim()
        ? await this.diagrams.replace(input.id, input.mermaid, title, userId)
        : (() => {
            throw BadRequest("Pass the drawing as `diagram` (octodraw diagram code) or `mermaid`.");
          })();
    return ref("canvas", canvas.id, canvas.title);
  }

  /** A stack with its note and canvas filled in — removed again if filling fails. */
  async createStack(
    userId: string,
    input: { title: string; noteMarkdown?: string; canvasDiagram?: string; canvasMermaid?: string; view?: keyof typeof VIEWS; project?: string; folder?: string },
  ) {
    const place = await this.placement(userId, input);
    const { stack, noteId, canvasId } = await this.stacks.create(
      await this.workspaceId(userId),
      { name: input.title.slice(0, 120) || "Untitled stack", ...place },
      userId,
    );
    try {
      await this.stacks.update(stack.id, { settings: { defaultView: VIEWS[input.view ?? "split"] } }, userId);
      if (input.noteMarkdown?.trim() && noteId) await this.noteMarkdown.replace(noteId, input.noteMarkdown, undefined, userId);
      if (input.canvasDiagram?.trim() && canvasId) await this.diagrams.replaceWithDiagram(canvasId, input.canvasDiagram, undefined, userId);
      else if (input.canvasMermaid?.trim() && canvasId) await this.diagrams.replace(canvasId, input.canvasMermaid, undefined, userId);
    } catch (err) {
      await this.stacks.archive(stack.id, userId).catch(() => {});
      throw err;
    }
    return { ...ref("stack", stack.id, stack.name, placed(stack)), noteId, canvasId };
  }

  /**
   * A deck: from slide markdown (--- between slides, ??? before a
   * slide's notes), or made from a note, stack or project (the original
   * stays as it is; design "ai" lets a model plan it).
   */
  async createDeck(
    userId: string,
    input: { title?: string; markdown?: string; from?: string; split?: "heading" | "divider"; design?: "rules" | "ai"; project?: string; folder?: string; workspaceId?: string },
  ) {
    const ws = await this.workspaceId(userId, input.workspaceId);
    const place = await this.placement(userId, input);
    if (input.from) {
      const kind = kindOf(input.from);
      if (kind !== "page" && kind !== "stack" && kind !== "project") throw BadRequest("A deck is made from a note, stack or project.");
      const deck = await this.decks.createFromSource(
        ws,
        {
          source: { kind, id: input.from, split: input.split ?? "heading" },
          textToNotes: true,
          onePerSlide: true,
          design: input.design ?? "rules",
          ...(input.title ? { title: input.title.slice(0, 120) } : {}),
          ...place,
        },
        userId,
      );
      return { ...ref("deck", deck.id, deck.title, placed(deck)), slides: slideCount(deck.document) };
    }
    const deck = await this.decks.create(
      ws,
      { title: input.title?.slice(0, 120) || "Untitled deck", ...place, ...(input.markdown ? { markdown: input.markdown } : {}) },
      userId,
    );
    return { ...ref("deck", deck.id, deck.title, placed(deck)), slides: slideCount(deck.document) };
  }

  async createProject(userId: string, input: { name: string }) {
    const nb = await this.projects.create(await this.workspaceId(userId), { name: input.name.slice(0, 120) }, userId);
    return ref("project", nb.id, nb.name);
  }

  async rename(userId: string, input: { id: string; name: string }): Promise<ItemRef | FolderRef> {
    if (input.id.startsWith("fld_")) return this.renameFolder(userId, { folder: input.id, name: input.name });
    const kind = kindOf(input.id);
    const name = input.name.slice(0, 120);
    if (kind === "page") return ref(kind, input.id, (await this.pages.update(input.id, { title: name }, userId)).title);
    if (kind === "canvas") return ref(kind, input.id, (await this.canvases.update(input.id, { title: name }, userId)).title);
    if (kind === "stack") return ref(kind, input.id, (await this.stacks.update(input.id, { name }, userId)).name);
    if (kind === "deck") return ref(kind, input.id, (await this.decks.update(input.id, { title: name }, userId)).title);
    return ref(kind, input.id, (await this.projects.update(input.id, { name }, userId)).name);
  }

  /**
   * Moves a note, canvas, stack or deck into a project (project: null takes
   * it out), and/or into one of its folders (`folder`: id or path, "/" for
   * the top level). With only `folder`, the project is the folder's (for a
   * path, the item's own). A folder id moves that folder instead, under
   * `folder` in the same project.
   */
  async move(userId: string, input: { id: string; project?: string | null; folder?: string | null }): Promise<ItemRef | FolderRef> {
    if (input.id.startsWith("fld_")) {
      if (input.project === null) throw BadRequest("Folders stay in their project.");
      if (input.folder === undefined || input.folder === null) throw BadRequest('Where to? Pass folder: a folder id or path, or "/" for the top level.');
      return this.moveFolder(userId, { folder: input.id, to: input.folder, project: input.project });
    }
    const kind = kindOf(input.id);
    if (kind === "project") throw BadRequest("Projects can't go inside projects.");
    const folderRef = input.folder ?? undefined;
    if (input.project === null && folderRef !== undefined) throw BadRequest("A folder needs its project: leave project out, or pass the project's id or name.");
    let projectId: string | null;
    let folderId: string | null | undefined;
    if (folderRef !== undefined) {
      // A path without a project is a folder of the item's own project.
      const project = input.project ?? (folderRef.startsWith("fld_") ? undefined : await this.currentProject(kind, input.id, userId));
      const where = await this.resolveFolder(userId, folderRef, project ?? undefined);
      projectId = where.projectId;
      folderId = where.folder?.id ?? null;
    } else {
      if (input.project === undefined) throw BadRequest("Where to? Pass project (id or exact name, null takes it out) and/or folder.");
      projectId = input.project ? await this.resolveProject(userId, input.project) : null;
    }
    if (kind === "page") return moved(kind, await this.pages.moveToProject(input.id, projectId, userId, folderId));
    if (kind === "canvas") return moved(kind, await this.canvases.moveToProject(input.id, projectId, userId, folderId));
    if (kind === "deck") return moved(kind, await this.decks.moveToProject(input.id, projectId, userId, folderId));
    return moved(kind, await this.stacks.moveToProject(input.id, projectId, userId, folderId));
  }

  /** The project an item is in now; a path names a folder of it. */
  private async currentProject(kind: ResourceKind, id: string, userId: string): Promise<string> {
    const projectId =
      kind === "page"
        ? (await this.pages.getOne(id, userId)).page.projectId
        : kind === "canvas"
          ? (await this.canvases.getOne(id, userId)).canvas.projectId
          : kind === "deck"
            ? (await this.decks.getOne(id, userId)).deck.projectId
            : (await this.stacks.getOne(id, userId)).stack.projectId;
    if (!projectId) throw BadRequest("It isn't in a project yet: pass project too, or use the folder's id (fld_…).");
    return projectId;
  }

  // --- Publish, share, delete (only when the person asked) -------------------

  async setPublished(userId: string, input: { id: string; published: boolean }) {
    if (input.id.startsWith("fig_")) {
      const figure = await this.figures.setPublished(input.id, input.published, userId);
      return { id: input.id, published: Boolean(figure.publishedAt), publicUrl: figure.publishedAt ? figure.url : null };
    }
    const state = await this.settings.setPublished(kindOf(input.id), input.id, input.published, userId);
    return { id: input.id, published: state.published, publicUrl: state.published ? state.publicUrl : null };
  }

  async share(actor: Actor, input: { id: string; email: string; role: "viewer" | "editor" }) {
    const r = await this.shares.add({ resourceKind: kindOf(input.id), resourceId: input.id, email: input.email, role: input.role }, actor);
    return { id: input.id, email: input.email.toLowerCase(), role: input.role, invited: r.user === null, emailSent: r.emailSent };
  }

  async setLinkAccess(userId: string, input: { id: string; access: "off" | "view" | "edit" }) {
    const kind = kindOf(input.id);
    await this.settings.setGeneralAccess(
      kind,
      input.id,
      input.access === "off"
        ? { linkAccess: "restricted", linkRole: "viewer" }
        : { linkAccess: "anyone_with_link", linkRole: input.access === "edit" ? "editor" : "viewer" },
      userId,
    );
    return { id: input.id, linkAccess: input.access, url: resourceUrl(kind, input.id) };
  }

  async remove(userId: string, input: { id: string }) {
    if (input.id.startsWith("fld_")) return this.deleteFolder(userId, { folder: input.id });
    const kind = kindOf(input.id);
    if (kind === "page") await this.pages.softDelete(input.id, userId);
    else if (kind === "canvas") await this.canvases.softDelete(input.id, userId);
    else if (kind === "stack") await this.stacks.archive(input.id, userId);
    else if (kind === "deck") await this.decks.softDelete(input.id, userId);
    else await this.projects.delete(input.id, userId);
    return {
      id: input.id,
      deleted: true,
      ...(kind === "project" ? { note: "The project's items moved to the top level; nothing inside was deleted." } : {}),
    };
  }
}

type OutlineBlock = { type?: string; content?: { text?: string }[] };
type OutlineSlide = { elements?: { kind?: string; role?: string; blocks?: OutlineBlock[] }[]; notes?: string; hidden?: boolean };

const slidesOf = (document: unknown): OutlineSlide[] =>
  Array.isArray((document as { slides?: unknown } | null)?.slides) ? (document as { slides: OutlineSlide[] }).slides : [];

const slideCount = (document: unknown) => slidesOf(document).length;

const textOf = (b: OutlineBlock | undefined) => (b?.content ?? []).map((c) => c.text ?? "").join("").trim();

/** A slide's title: its title box, else the first text box with a heading (as @octonote/slides' slideTitle). */
const slideHeading = (s: OutlineSlide) => {
  const texts = (s.elements ?? []).filter((e) => e.kind === "text");
  const box = texts.find((t) => t.role === "title") ?? texts.find((t) => (t.blocks ?? []).some((b) => b.type === "heading"));
  return textOf(box?.blocks?.find((b) => b.type === "heading") ?? box?.blocks?.find((b) => textOf(b)));
};

/** A deck as text an assistant can read: each slide's title, how many objects it has, and its notes. */
function deckText(title: string, document: unknown): string {
  const slides = slidesOf(document);
  const lines = slides.map((s, i) => `${i + 1}. ${slideHeading(s) || "(no title)"} [${(s.elements ?? []).length} object(s)${s.hidden ? ", hidden" : ""}]${s.notes ? `\n   notes: ${s.notes.replace(/\s+/g, " ").slice(0, 300)}` : ""}`);
  return `Deck "${title}", ${slides.length} slide(s):\n${lines.join("\n") || "(empty)"}\nPresent it from its link in Octonote.`;
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The card's view of a deck: its slides as a numbered outline. */
function deckHtml(document: unknown): string {
  const items = slidesOf(document)
    .filter((s) => !s.hidden)
    .map((s) => `<li>${escapeHtml(slideHeading(s) || "Untitled slide")}</li>`)
    .join("");
  return `<ol>${items}</ol>`;
}

/** Where an item sits, for ItemRef. */
const placed = (row: { projectId: string | null; folderId: string | null }) => ({ projectId: row.projectId, folderId: row.folderId });

/** A moved item as ItemRef. */
function moved(kind: ResourceKind, row: { id: string; title?: string; name?: string; projectId: string | null; folderId: string | null }): ItemRef {
  return ref(kind, row.id, row.title ?? row.name ?? "", placed(row));
}

/** "Q1 / Research/" → ["Q1", "Research"]; "/" and "" → [] (the top level). */
function folderPathParts(path: string): string[] {
  return path
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
}

/** A folder's path inside its project, e.g. "Q1/Research". */
function pathOf(id: string, all: Folder[]): string {
  const byId = new Map(all.map((f) => [f.id, f]));
  const names: string[] = [];
  const seen = new Set<string>();
  let cursor = byId.get(id);
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    names.unshift(cursor.name);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return names.join("/");
}

/** A project's folders and items as an indented list: each folder, then what's in it; top-level items last. */
function projectTreeText(folders: Folder[], items: { line: string; folderId: string | null }[]): string {
  const known = new Set(folders.map((f) => f.id));
  const inFolder = new Map<string | null, string[]>();
  for (const it of items) {
    const key = it.folderId && known.has(it.folderId) ? it.folderId : null;
    inFolder.set(key, [...(inFolder.get(key) ?? []), it.line]);
  }
  const lines: string[] = [];
  const walk = (nodes: FolderTreeNode<Folder>[], indent: string) => {
    for (const n of nodes) {
      lines.push(`${indent}- folder ${n.folder.id}: ${n.folder.name}/`);
      walk(n.children, `${indent}  `);
      for (const line of inFolder.get(n.folder.id) ?? []) lines.push(`${indent}  - ${line}`);
    }
  };
  walk(buildFolderTree(folders), "");
  for (const line of inFolder.get(null) ?? []) lines.push(`- ${line}`);
  return lines.join("\n");
}
