/**
 * Folders inside a project (fld_…). They only arrange a project's notes,
 * canvases, stacks and decks and nest up to 10 levels; sharing and
 * publishing stay on the project. Commands name a folder by id or by its
 * path inside the project ("Q1/Research"); "/" is the project's top level.
 * (The CLI has no private workspace deps, so the tree helpers are its own.)
 */
import { resolveProject, type Ctx } from "./context.js";
import { CliError, usage } from "./errors.js";

export interface FolderRow {
  id: string;
  projectId: string;
  parentId: string | null;
  name: string;
  position: number;
}

/** A folder as commands print it. */
export interface FolderOut {
  kind: "folder";
  id: string;
  name: string;
  projectId: string;
  parentId: string | null;
  /** Its path inside the project, e.g. "Q1/Research". */
  path: string;
  /** 1 at the project's top level. */
  depth: number;
  /** The project page opened at this folder. */
  url: string;
}

export const FOLDER_ID =
  /^fld_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** "Q1 / Research/" → ["Q1", "Research"]; "/" and "" → [] (the top level). */
export function pathParts(path: string): string[] {
  return path
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
}

/** The folder and its parents, top first. Stops at a missing parent or a loop. */
function chain(id: string, all: readonly FolderRow[]): FolderRow[] {
  const byId = new Map(all.map((f) => [f.id, f]));
  const out: FolderRow[] = [];
  const seen = new Set<string>();
  let cursor = byId.get(id);
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    out.unshift(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return out;
}

export function folderPath(id: string, all: readonly FolderRow[]): string {
  return chain(id, all)
    .map((f) => f.name)
    .join("/");
}

export function folderOut(
  ctx: Ctx,
  f: FolderRow,
  all: readonly FolderRow[],
): FolderOut {
  return {
    kind: "folder",
    id: f.id,
    name: f.name,
    projectId: f.projectId,
    parentId: f.parentId,
    path: folderPath(f.id, all),
    depth: chain(f.id, all).length,
    url: `${ctx.config.webUrl}/project/${f.projectId}?folder=${f.id}`,
  };
}

const bySiblingOrder = (a: FolderRow, b: FolderRow) =>
  a.position - b.position ||
  a.name.localeCompare(b.name, undefined, {
    numeric: true,
    sensitivity: "base",
  }) ||
  a.id.localeCompare(b.id);

export interface TreeNode {
  folder: FolderRow;
  children: TreeNode[];
}

/** The flat list as a tree. Never loops: orphans and folders in a cycle go to the top level, each folder once. */
export function folderTree(all: readonly FolderRow[]): TreeNode[] {
  const byId = new Map(all.map((f) => [f.id, f]));
  const kids = new Map<string, FolderRow[]>();
  const roots: FolderRow[] = [];
  for (const f of byId.values()) {
    if (f.parentId && f.parentId !== f.id && byId.has(f.parentId))
      kids.set(f.parentId, [...(kids.get(f.parentId) ?? []), f]);
    else roots.push(f);
  }
  const seen = new Set<string>();
  const grow = (f: FolderRow): TreeNode => {
    seen.add(f.id);
    const children = (kids.get(f.id) ?? []).sort(bySiblingOrder);
    return {
      folder: f,
      children: children.filter((c) => !seen.has(c.id)).map(grow),
    };
  };
  const tree = roots.sort(bySiblingOrder).map(grow);
  for (const f of [...byId.values()].sort(bySiblingOrder))
    if (!seen.has(f.id)) tree.push(grow(f));
  return tree;
}

/** The tree depth first: a folder, then its sub-folders. */
export function flatten(tree: readonly TreeNode[]): FolderRow[] {
  const out: FolderRow[] = [];
  const walk = (nodes: readonly TreeNode[]) => {
    for (const n of nodes) {
      out.push(n.folder);
      walk(n.children);
    }
  };
  walk(tree);
  return out;
}

/** A project's folders with what's directly in each, as indented lines (top-level items last). */
export function renderFolderTree(
  all: readonly FolderRow[],
  items: readonly {
    kind: string;
    id: string;
    title: string;
    folderId?: string | null;
  }[],
): string {
  const known = new Set(all.map((f) => f.id));
  const inFolder = new Map<string | null, (typeof items)[number][]>();
  for (const it of items) {
    const key = it.folderId && known.has(it.folderId) ? it.folderId : null;
    inFolder.set(key, [...(inFolder.get(key) ?? []), it]);
  }
  const line = (it: (typeof items)[number]) =>
    `${it.kind} ${it.title || "Untitled"}  ${it.id}`;
  const lines: string[] = [];
  const walk = (nodes: readonly TreeNode[], indent: string) => {
    for (const n of nodes) {
      lines.push(`${indent}▸ ${n.folder.name}/  ${n.folder.id}`);
      walk(n.children, `${indent}  `);
      for (const it of inFolder.get(n.folder.id) ?? [])
        lines.push(`${indent}  ${line(it)}`);
    }
  };
  walk(folderTree(all), "");
  for (const it of inFolder.get(null) ?? []) lines.push(line(it));
  return lines.join("\n");
}

export function listFolders(ctx: Ctx, projectId: string): Promise<FolderRow[]> {
  return ctx.api.get<FolderRow[]>(`/projects/${projectId}/folders`);
}

export interface ResolvedFolder {
  projectId: string;
  /** null: the project's top level ("/"). */
  folder: FolderRow | null;
  /** All the project's folders. */
  folders: FolderRow[];
}

/**
 * A folder by id (fld_…) or path inside a project (names matched ignoring
 * case). A path needs the project (`project`, an id or exact name, or
 * `projectId` already known); an id finds its project itself among the
 * workspace's folders, or in `project` when given.
 */
export async function resolveFolder(
  ctx: Ctx,
  ref: string,
  where: { project?: string; projectId?: string } = {},
): Promise<ResolvedFolder> {
  const projectId =
    where.projectId ??
    (where.project ? (await resolveProject(ctx, where.project)).id : undefined);
  const id = ref.trim();
  if (id.startsWith("fld_")) {
    if (!FOLDER_ID.test(id))
      throw usage(
        `"${ref}" isn't a folder id.`,
        "Folder ids look like fld_<uuid>; `octonote folder list --project <project>` shows them.",
      );
    if (projectId) {
      const folders = await listFolders(ctx, projectId);
      const folder = folders.find((f) => f.id === id);
      if (!folder)
        throw new CliError(`Folder ${id} isn't in that project.`, "NOT_FOUND", {
          hint: "`octonote folder list --project <project>` shows its folders.",
        });
      return { projectId, folder, folders };
    }
    const ws = await ctx.workspaceId();
    const mine = await ctx.api.get<FolderRow[]>(`/workspaces/${ws}/folders`);
    const folder = mine.find((f) => f.id === id);
    if (!folder)
      throw new CliError(`No folder ${id} in this workspace.`, "NOT_FOUND", {
        hint: "For a project shared with you from another workspace, pass --project too.",
      });
    return {
      projectId: folder.projectId,
      folder,
      folders: mine.filter((f) => f.projectId === folder.projectId),
    };
  }
  if (!projectId)
    throw usage(
      `Which project is the folder "${ref}" in?`,
      "Pass --project <id|name>, or use the folder's id (fld_…).",
    );
  const folders = await listFolders(ctx, projectId);
  let parent: FolderRow | null = null;
  const parts = pathParts(id);
  for (const [i, part] of parts.entries()) {
    const siblings = folders.filter((f) => f.parentId === (parent?.id ?? null));
    const exact = siblings.filter((f) => f.name === part);
    const matches = exact.length
      ? exact
      : siblings.filter(
          (f) => f.name.trim().toLowerCase() === part.toLowerCase(),
        );
    const at =
      i === 0
        ? "at the project's top level"
        : `in "${parts.slice(0, i).join("/")}"`;
    if (!matches.length)
      throw new CliError(`No folder called "${part}" ${at}.`, "NOT_FOUND", {
        hint: "`octonote folder list --project <project>` shows them; `octonote folder create` makes one.",
      });
    if (matches.length > 1)
      throw usage(
        `More than one folder is called "${part}" ${at}.`,
        `Use its id: ${matches.map((m) => m.id).join(", ")}`,
      );
    parent = matches[0]!;
  }
  return { projectId, folder: parent, folders };
}

/**
 * Where a new item goes, from --project and --folder: `{}` (top level of the
 * workspace), a project, or a project and one of its folders. A folder id
 * alone picks its project.
 */
export async function placement(
  ctx: Ctx,
  opts: { project?: string; folder?: string },
): Promise<{ projectId?: string; folderId?: string }> {
  if (opts.folder !== undefined) {
    const { projectId, folder } = await resolveFolder(ctx, opts.folder, {
      project: opts.project,
    });
    return { projectId, ...(folder ? { folderId: folder.id } : {}) };
  }
  return opts.project
    ? { projectId: (await resolveProject(ctx, opts.project)).id }
    : {};
}
