/**
 * Projects: folders for notes, canvases, stacks and decks (ids ntb_…; they
 * used to be called notebooks, and `octonote notebook` is a hidden alias).
 * Before 1.0 `project` meant a note + canvas side by side — now a stack:
 * old-style `project create --note …` and `project show prj_…` still do
 * that, with a warning on stderr.
 */
import { Option, type Command } from "commander";
import { resolveProject, type Ctx } from "../core/context.js";
import { flatten, folderOut, folderTree, renderFolderTree, type FolderRow } from "../core/folders.js";
import { emit, table, warn } from "../core/output.js";
import { describeItem, item, type Item } from "../core/resources.js";
import { action } from "../core/run.js";
import { renderProject } from "../core/terminal-items.js";
import { dimUrl } from "../core/terminal-markdown.js";
import { createStack, showStack, type StackCreateOptions } from "./stack.js";

interface Folder {
  id: string;
  name: string;
  updatedAt: string;
  counts?: { notes: number; canvases: number; stacks: number; decks?: number };
  publishedAt?: string | null;
}

interface Entry {
  id: string;
  title?: string;
  name?: string;
  projectId?: string | null;
  folderId?: string | null;
  updatedAt?: string;
  publishedAt?: string | null;
}

interface Contents {
  project: Folder;
  notes: Entry[];
  canvases: Entry[];
  stacks: Entry[];
  decks?: Entry[];
  /** Flat (parent, then position); older APIs leave it out. */
  folders?: FolderRow[];
}

/** Options of the old `project create` (now `stack create`), in the order they're named in the warning. */
const STACK_FLAGS: [keyof StackCreateOptions, string][] = [
  ["note", "--note"],
  ["canvasDiagram", "--canvas-diagram"],
  ["canvasMermaid", "--canvas-mermaid"],
  ["view", "--view"],
  ["description", "--description"],
  ["notebook", "--notebook"],
  ["publish", "--publish"],
];

const PRJ_ID = /(prj|stk)_[0-9a-f-]{36}/;

const hidden = (flags: string, description: string) =>
  new Option(flags, description).hideHelp();

function addFolderCommands(cmd: Command, { compat }: { compat: boolean }) {
  cmd
    .command("list")
    .description("List projects with what's inside")
    .action(
      action(async (ctx) => {
        const ws = await ctx.workspaceId();
        const rows = await ctx.api.get<Folder[]>(`/workspaces/${ws}/projects`);
        emit(
          rows.map((n) => ({
            ...item(ctx, "project", n),
            counts: n.counts
              ? {
                  notes: n.counts.notes,
                  canvases: n.counts.canvases,
                  stacks: n.counts.stacks,
                  ...(n.counts.decks !== undefined ? { decks: n.counts.decks } : {}),
                }
              : null,
          })),
          (list) =>
            table(
              list.map((n) => ({
                id: n.id,
                name: n.title,
                contents: n.counts
                  ? `${n.counts.notes} notes · ${n.counts.canvases} canvases · ${n.counts.stacks} stacks${n.counts.decks !== undefined ? ` · ${n.counts.decks} decks` : ""}`
                  : "",
              })),
              ["id", "name", "contents"],
            ),
        );
      }),
    );

  const create = cmd
    .command("create")
    .description("Create a project (a folder)")
    .argument("<name>", "project name");
  if (compat) {
    // The old `project create` made a note + canvas; its options still do (as a stack).
    create
      .addOption(hidden("-d, --description <text>", "stack: one-line description"))
      .addOption(hidden("--note <path>", "stack: markdown for its note"))
      .addOption(hidden("--canvas-diagram <path>", "stack: diagram code for its canvas"))
      .addOption(hidden("--canvas-mermaid <path>", "stack: mermaid for its canvas"))
      .addOption(hidden("--view <view>", "stack: notes | canvas | split"))
      .addOption(hidden("-n, --notebook <project>", "stack: the project to put it in"))
      .addOption(hidden("--publish", "stack: publish it"));
  }
  create.action(
    action(async (ctx, name: string, opts: StackCreateOptions) => {
      const used = STACK_FLAGS.find(([key]) => opts[key] !== undefined);
      if (used) {
        warn(
          `octonote: \`project create ${used[1]}\` now makes a stack; use \`octonote stack create\`.`,
        );
        return createStack(ctx, name, opts);
      }
      const ws = await ctx.workspaceId();
      const folder = await ctx.api.post<Folder>(`/workspaces/${ws}/projects`, {
        name: name.slice(0, 120),
      });
      emit(item(ctx, "project", folder), describeItem);
    }),
  );

  cmd
    .command("show")
    .description("Show a project and what's inside (id or exact name)")
    .argument("<project>", "project id (ntb_…) or exact name")
    .action(
      action(async (ctx, ref: string) => {
        if (compat && PRJ_ID.test(ref)) {
          warn(
            "octonote: `project show prj_…` now shows a stack; use `octonote stack show`.",
          );
          return showStack(ctx, ref);
        }
        await showFolder(ctx, ref);
      }),
    );
}

async function showFolder(ctx: Ctx, ref: string) {
  const { id } = await resolveProject(ctx, ref);
  const c = await ctx.api.get<Contents>(`/projects/${id}`);
  // Everything in a published project is public, whatever its own state.
  const inside = (kind: "page" | "canvas" | "stack" | "deck", rows: Entry[]) =>
    rows.map((r): Item & { published: boolean } => ({
      ...item(ctx, kind, r),
      published: Boolean(r.publishedAt ?? c.project.publishedAt),
    }));
  const folders = c.folders ?? [];
  emit(
    {
      ...item(ctx, "project", c.project),
      // Depth first, each with its path; items carry their folderId.
      folders: flatten(folderTree(folders)).map((f) => folderOut(ctx, f, folders)),
      items: [
        ...inside("page", c.notes),
        ...inside("canvas", c.canvases),
        ...inside("stack", c.stacks ?? []),
        ...inside("deck", c.decks ?? []),
      ],
    },
    (d) =>
      [
        renderProject(d.title, d.items),
        d.folders.length ? `Folders\n\n${renderFolderTree(folders, d.items)}` : "",
        dimUrl(d.url),
      ]
        .filter(Boolean)
        .join("\n\n"),
  );
}

export function registerProject(program: Command) {
  addFolderCommands(
    program
      .command("project")
      .description("Projects: folders for notes, canvases, stacks and decks"),
    { compat: true },
  );
  // Projects used to be called notebooks: keep the old command working, unlisted.
  addFolderCommands(
    program
      .command("notebook", { hidden: true })
      .description("Old name of `project` (folders)"),
    { compat: false },
  );
}
