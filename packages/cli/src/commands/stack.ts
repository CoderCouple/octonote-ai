/**
 * Stacks: one note and one canvas side by side (ids stk_…, older ones
 * prj_…). They used to be called splits, and before that projects:
 * `octonote split` is a hidden alias, and old-style `project create --note …`
 * and `project show prj_…` land here too, with a warning.
 */
import type { Command } from "commander";
import type { Ctx } from "../core/context.js";
import { usage } from "../core/errors.js";
import { parseFrontMatter } from "../core/frontmatter.js";
import { readContent } from "../core/input.js";
import { placement } from "../core/folders.js";
import { folderOption, notebookAlias, projectOption, projectRef } from "../core/options.js";
import { emit, outputMode } from "../core/output.js";
import { appUrl, parseRef } from "../core/refs.js";
import { describeItem, item, setPublished } from "../core/resources.js";
import { action } from "../core/run.js";
import { renderStack } from "../core/terminal-items.js";
import { dimUrl } from "../core/terminal-markdown.js";

interface Stack {
  id: string;
  name: string;
  projectId: string | null;
  updatedAt: string;
  noteId: string | null;
  canvasId: string | null;
}

const VIEWS = {
  notes: "notes",
  note: "notes",
  canvas: "canvas",
  split: "split",
} as const;

export interface StackCreateOptions {
  description?: string;
  note?: string;
  canvasDiagram?: string;
  canvasMermaid?: string;
  view?: string;
  project?: string;
  folder?: string;
  notebook?: string;
  publish?: boolean;
}

/** `stack create`: the stack, its note and its canvas in one go. */
export async function createStack(
  ctx: Ctx,
  name: string,
  opts: StackCreateOptions,
) {
  const view = VIEWS[(opts.view ?? "split") as keyof typeof VIEWS];
  if (!view)
    throw usage(`Unknown --view "${opts.view}".`, "Use notes, canvas or split.");
  if (opts.canvasDiagram && opts.canvasMermaid)
    throw usage("Use one of --canvas-diagram or --canvas-mermaid.");
  if (
    [opts.note, opts.canvasDiagram, opts.canvasMermaid].filter((f) => f === "-")
      .length > 1
  )
    throw usage(
      "Only one of --note / --canvas-diagram / --canvas-mermaid can read stdin.",
    );
  // Read everything first so a bad file doesn't leave a half-made stack.
  const noteMd = opts.note
    ? parseFrontMatter((await readContent({ file: opts.note })) ?? "").body
    : null;
  const diagram = opts.canvasDiagram
    ? await readContent({ file: opts.canvasDiagram })
    : null;
  const mermaid = opts.canvasMermaid
    ? await readContent({ file: opts.canvasMermaid })
    : null;
  const place = await placement(ctx, { project: projectRef(opts), folder: opts.folder });
  const ws = await ctx.workspaceId();
  const p = await ctx.api.post<Stack>(`/workspaces/${ws}/stacks`, {
    name: name.slice(0, 120),
    ...(opts.description ? { description: opts.description } : {}),
    ...place,
  });
  try {
    await ctx.api.patch(`/stacks/${p.id}`, {
      settings: { defaultView: view },
    });
    if (noteMd?.trim() && p.noteId)
      await ctx.api.put(`/pages/${p.noteId}/markdown`, { markdown: noteMd });
    if (diagram?.trim() && p.canvasId)
      await ctx.api.put(`/canvases/${p.canvasId}/diagram`, { diagram });
    else if (mermaid?.trim() && p.canvasId)
      await ctx.api.put(`/canvases/${p.canvasId}/mermaid`, { mermaid });
  } catch (err) {
    // The server only checks the note and diagram once the stack exists:
    // remove it again rather than leave it half made.
    await ctx.api.delete(`/stacks/${p.id}`).catch(() => {});
    throw err;
  }
  const out = {
    ...item(ctx, "stack", p),
    noteId: p.noteId,
    canvasId: p.canvasId,
    ...(opts.publish
      ? {
          publicUrl: (await setPublished(ctx, "stack", p.id, true)).publicUrl,
        }
      : {}),
  };
  emit(out, (d) => `${describeItem(d)}\n  note ${d.noteId} · canvas ${d.canvasId}`);
}

/** `stack show`: the note, then the canvas (JSON: the ids of both). */
export async function showStack(ctx: Ctx, ref: string) {
  const { id } = parseRef(ref, "stack");
  const p = await ctx.api.get<Stack>(`/stacks/${id}`);
  // People read the note and canvas here; agents get the ids and fetch what they need.
  const [note, canvas] =
    outputMode() === "pretty"
      ? await Promise.all([
          p.noteId
            ? ctx.api.get<{ markdown: string }>(`/pages/${p.noteId}/markdown`)
            : null,
          p.canvasId
            ? ctx.api.get<{ document?: unknown }>(`/canvases/${p.canvasId}`)
            : null,
        ])
      : [null, null];
  emit(
    {
      ...item(ctx, "stack", p),
      noteId: p.noteId,
      canvasId: p.canvasId,
      noteUrl: p.noteId ? appUrl(ctx.config.webUrl, "page", p.noteId) : null,
      canvasUrl: p.canvasId
        ? appUrl(ctx.config.webUrl, "canvas", p.canvasId)
        : null,
    },
    (d) =>
      `${renderStack(d.title, note?.markdown ?? null, canvas?.document)}\n\n${dimUrl(d.url)}`,
  );
}

function addStackCommands(cmd: Command) {
  cmd
    .command("create")
    .description(
      "Create a stack; fill its note from markdown and draw its canvas from diagram code (or mermaid) in one go",
    )
    .argument("<name>", "stack name")
    .option("-d, --description <text>", "one-line description")
    .option("--note <path>", 'markdown file for the stack\'s note ("-" for stdin)')
    .option(
      "--canvas-diagram <path>",
      "octodraw diagram code file to draw on the stack's canvas (see `canvas syntax`)",
    )
    .option(
      "--canvas-mermaid <path>",
      "fallback: mermaid flowchart or class diagram file to draw on the stack's canvas",
    )
    .option("--view <view>", "what readers see first: notes | canvas | split (side by side)", "split")
    .addOption(projectOption("put it in a project (id or exact name)"))
    .addOption(folderOption())
    .addOption(notebookAlias())
    .option("--publish", "publish it to the web and print the public URL")
    .action(
      action((ctx, name: string, opts: StackCreateOptions) =>
        createStack(ctx, name, opts),
      ),
    );

  cmd
    .command("show")
    .description("Print a stack: its note, then its canvas (JSON: the ids of both)")
    .argument("<stack>", "stack id (stk_… or prj_…) or URL")
    .action(action((ctx, ref: string) => showStack(ctx, ref)));
}

export function registerStack(program: Command) {
  addStackCommands(
    program
      .command("stack")
      .description("Stacks: one note and one canvas, side by side"),
  );
  // Stacks used to be called splits: keep the old command working, unlisted.
  addStackCommands(
    program
      .command("split", { hidden: true })
      .description("Old name of `stack`"),
  );
}
