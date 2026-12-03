import type { Command } from "commander";
import { resolveNotebook } from "../core/context.js";
import { usage } from "../core/errors.js";
import { parseFrontMatter } from "../core/frontmatter.js";
import { readContent } from "../core/input.js";
import { emit, outputMode } from "../core/output.js";
import { appUrl, parseRef } from "../core/refs.js";
import { describeItem, item, setPublished } from "../core/resources.js";
import { action } from "../core/run.js";
import { renderProject } from "../core/terminal-items.js";
import { dimUrl } from "../core/terminal-markdown.js";

interface Project {
  id: string;
  name: string;
  notebookId: string | null;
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

export function registerProject(program: Command) {
  const project = program
    .command("project")
    .description("Projects: one note and one canvas, side by side");

  project
    .command("create")
    .description(
      "Create a project; fill its note from markdown and draw its canvas from diagram code (or mermaid) in one go",
    )
    .argument("<name>", "project name")
    .option("-d, --description <text>", "one-line description")
    .option(
      "--note <path>",
      'markdown file for the project\'s note ("-" for stdin)',
    )
    .option(
      "--canvas-diagram <path>",
      "octodraw diagram code file to draw on the project's canvas (see `canvas syntax`)",
    )
    .option(
      "--canvas-mermaid <path>",
      "fallback: mermaid flowchart or class diagram file to draw on the project's canvas",
    )
    .option(
      "--view <view>",
      "what readers see first: notes | canvas | split",
      "split",
    )
    .option(
      "-n, --notebook <notebook>",
      "put it in a notebook (id or exact name)",
    )
    .option("--publish", "publish it to the web and print the public URL")
    .action(
      action(
        async (
          ctx,
          name: string,
          opts: {
            description?: string;
            note?: string;
            canvasDiagram?: string;
            canvasMermaid?: string;
            view: string;
            notebook?: string;
            publish?: boolean;
          },
        ) => {
          const view = VIEWS[opts.view as keyof typeof VIEWS];
          if (!view)
            throw usage(
              `Unknown --view "${opts.view}".`,
              "Use notes, canvas or split.",
            );
          if (opts.canvasDiagram && opts.canvasMermaid)
            throw usage("Use one of --canvas-diagram or --canvas-mermaid.");
          if ([opts.note, opts.canvasDiagram, opts.canvasMermaid].filter((f) => f === "-").length > 1)
            throw usage(
              "Only one of --note / --canvas-diagram / --canvas-mermaid can read stdin.",
            );
          // Read everything first so a bad file doesn't leave a half-made project.
          const noteMd = opts.note
            ? parseFrontMatter((await readContent({ file: opts.note })) ?? "")
                .body
            : null;
          const diagram = opts.canvasDiagram
            ? await readContent({ file: opts.canvasDiagram })
            : null;
          const mermaid = opts.canvasMermaid
            ? await readContent({ file: opts.canvasMermaid })
            : null;
          const notebookId = opts.notebook
            ? (await resolveNotebook(ctx, opts.notebook)).id
            : undefined;
          const ws = await ctx.workspaceId();
          const p = await ctx.api.post<Project>(`/workspaces/${ws}/projects`, {
            name: name.slice(0, 120),
            ...(opts.description ? { description: opts.description } : {}),
            ...(notebookId ? { notebookId } : {}),
          });
          try {
            await ctx.api.patch(`/projects/${p.id}`, {
              settings: { defaultView: view },
            });
            if (noteMd?.trim() && p.noteId)
              await ctx.api.put(`/pages/${p.noteId}/markdown`, {
                markdown: noteMd,
              });
            if (diagram?.trim() && p.canvasId)
              await ctx.api.put(`/canvases/${p.canvasId}/diagram`, { diagram });
            else if (mermaid?.trim() && p.canvasId)
              await ctx.api.put(`/canvases/${p.canvasId}/mermaid`, { mermaid });
          } catch (err) {
            // The server only checks the note and diagram once the project
            // exists: remove it again rather than leave it half made.
            await ctx.api.delete(`/projects/${p.id}`).catch(() => {});
            throw err;
          }
          const out = {
            ...item(ctx, "project", p),
            noteId: p.noteId,
            canvasId: p.canvasId,
            ...(opts.publish
              ? {
                  publicUrl: (await setPublished(ctx, "project", p.id, true))
                    .publicUrl,
                }
              : {}),
          };
          emit(
            out,
            (d) =>
              `${describeItem(d)}\n  note ${d.noteId} · canvas ${d.canvasId}`,
          );
        },
      ),
    );

  project
    .command("show")
    .description("Print a project: its note, then its canvas (JSON: the ids of both)")
    .argument("<project>", "project id (prj_…) or URL")
    .action(
      action(async (ctx, ref: string) => {
        const { id } = parseRef(ref, "project");
        const p = await ctx.api.get<Project>(`/projects/${id}`);
        // People read the note and canvas here; agents get the ids and fetch what they need.
        const [note, canvas] =
          outputMode() === "pretty"
            ? await Promise.all([
                p.noteId ? ctx.api.get<{ markdown: string }>(`/pages/${p.noteId}/markdown`) : null,
                p.canvasId ? ctx.api.get<{ document?: unknown }>(`/canvases/${p.canvasId}`) : null,
              ])
            : [null, null];
        emit(
          {
            ...item(ctx, "project", p),
            noteId: p.noteId,
            canvasId: p.canvasId,
            noteUrl: p.noteId
              ? appUrl(ctx.config.webUrl, "page", p.noteId)
              : null,
            canvasUrl: p.canvasId
              ? appUrl(ctx.config.webUrl, "canvas", p.canvasId)
              : null,
          },
          (d) =>
            `${renderProject(d.title, note?.markdown ?? null, canvas?.document)}\n\n${dimUrl(d.url)}`,
        );
      }),
    );
}
