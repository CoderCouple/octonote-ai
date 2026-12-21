import { writeFile } from "node:fs/promises";
import type { Command } from "commander";
import { resolveProject } from "../core/context.js";
import { usage } from "../core/errors.js";
import { readContent } from "../core/input.js";
import { emit } from "../core/output.js";
import { parseRef } from "../core/refs.js";
import { describeItem, item, setPublished } from "../core/resources.js";
import { notebookAlias, projectOption, projectRef } from "../core/options.js";
import { action } from "../core/run.js";
import { canvasOutline, renderCanvas } from "../core/terminal-items.js";
import { dimUrl } from "../core/terminal-markdown.js";
import { registerCanvasImage } from "./figure.js";

interface Canvas {
  id: string;
  title: string;
  projectId: string | null;
  updatedAt: string;
  document?: unknown;
}

/** Canvas JSON from `canvas pull`: an octodraw document, `{ version: 1, items: [...] }`. */
function parseCanvasJson(text: string): unknown {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw usage(
      "That file isn't JSON.",
      "`canvas push` takes canvas JSON from `canvas pull`; to draw from a diagram use --from-mermaid.",
    );
  }
  if (
    !doc ||
    typeof doc !== "object" ||
    (doc as { version?: unknown }).version !== 1 ||
    !Array.isArray((doc as { items?: unknown }).items)
  ) {
    throw usage(
      "That JSON isn't an Octonote canvas (it needs `version: 1` and an `items` list).",
      "Start from `canvas pull <id>`; to draw from a diagram use --from-mermaid.",
    );
  }
  return doc;
}

export function registerCanvas(program: Command) {
  const canvas = program
    .command("canvas")
    .description(
      "Canvases: draw them from octodraw diagram code (or mermaid), or push canvas JSON",
    );

  canvas
    .command("create")
    .description(
      "Create a canvas — drawn from octodraw diagram code (or a mermaid flowchart or class diagram), from canvas JSON, or empty",
    )
    .argument("[title]", "title", "Untitled canvas")
    .option(
      "-d, --from-diagram <path>",
      'octodraw diagram code file ("-" for stdin): icons, groups, colours (see `canvas syntax`)',
    )
    .option(
      "-m, --from-mermaid <path>",
      'fallback: mermaid flowchart or class diagram file ("-" for stdin), drawn as plain shapes',
    )
    .option("-f, --file <path>", "canvas JSON (from `canvas pull`)")
    .addOption(projectOption("put it in a project (id or exact name)"))
    .addOption(notebookAlias())
    .option("--publish", "publish it to the web and print the public URL")
    .action(
      action(
        async (
          ctx,
          title: string,
          opts: {
            fromDiagram?: string;
            fromMermaid?: string;
            file?: string;
            project?: string;
            notebook?: string;
            publish?: boolean;
          },
        ) => {
          if ([opts.fromDiagram, opts.fromMermaid, opts.file].filter(Boolean).length > 1)
            throw usage("Use one of --from-diagram, --from-mermaid or --file.");
          const diagram = opts.fromDiagram
            ? await readContent({ file: opts.fromDiagram })
            : null;
          const mermaid = opts.fromMermaid
            ? await readContent({ file: opts.fromMermaid })
            : null;
          const document = opts.file
            ? parseCanvasJson((await readContent({ file: opts.file })) ?? "")
            : null;
          const folder = projectRef(opts);
          const projectId = folder
            ? (await resolveProject(ctx, folder)).id
            : undefined;
          const ws = await ctx.workspaceId();
          let row = await ctx.api.post<Canvas>(`/workspaces/${ws}/canvases`, {
            title: title.slice(0, 120),
            ...(projectId ? { projectId } : {}),
            ...(diagram?.trim() ? { diagram } : {}),
            ...(mermaid?.trim() ? { mermaid } : {}),
          });
          if (document)
            row = await ctx.api.patch<Canvas>(`/canvases/${row.id}`, {
              document,
            });
          const out = item(ctx, "canvas", row);
          if (opts.publish)
            out.publicUrl = (
              await setPublished(ctx, "canvas", row.id, true)
            ).publicUrl;
          emit(out, describeItem);
        },
      ),
    );

  canvas
    .command("show")
    .alias("read")
    .description("Print a canvas as an outline: its figures, words and connections")
    .argument("<canvas>", "canvas id (cnv_…) or URL")
    .action(
      action(async (ctx, ref: string) => {
        const { id } = parseRef(ref, "canvas");
        const row = await ctx.api.get<Canvas>(`/canvases/${id}`);
        emit(
          { ...item(ctx, "canvas", row), ...canvasOutline(row.document) },
          (d) => `${renderCanvas(d.title, row.document)}\n\n${dimUrl(d.url)}`,
        );
      }),
    );

  canvas
    .command("redraw")
    .description("Replace a canvas with a drawing of octodraw diagram code (or a mermaid flowchart or class diagram)")
    .argument("<canvas>", "canvas id (cnv_…) or URL")
    .option(
      "-d, --from-diagram <path>",
      'octodraw diagram code file ("-" for stdin; see `canvas syntax`)',
    )
    .option(
      "-m, --from-mermaid <path>",
      'fallback: mermaid flowchart or class diagram file ("-" for stdin)',
    )
    .action(
      action(async (ctx, ref: string, opts: { fromDiagram?: string; fromMermaid?: string }) => {
        const { id } = parseRef(ref, "canvas");
        if (Boolean(opts.fromDiagram) === Boolean(opts.fromMermaid))
          throw usage("Pass one of --from-diagram or --from-mermaid.");
        const row = opts.fromDiagram
          ? await ctx.api.put<Canvas>(`/canvases/${id}/diagram`, {
              diagram: (await readContent({ file: opts.fromDiagram })) ?? "",
            })
          : await ctx.api.put<Canvas>(`/canvases/${id}/mermaid`, {
              mermaid: (await readContent({ file: opts.fromMermaid! })) ?? "",
            });
        emit(item(ctx, "canvas", row), (i) => `Redrew ${describeItem(i)}`);
      }),
    );

  canvas
    .command("syntax")
    .description("Print the octodraw diagram language that --from-diagram draws with")
    .action(
      action(async (ctx) => {
        const { syntax } = await ctx.api.get<{ syntax: string }>("/diagram-syntax");
        emit({ syntax }, (d) => d.syntax);
      }),
    );

  canvas
    .command("pull")
    .description("Save a canvas as JSON (Octonote canvas format: { version: 1, items })")
    .argument("<canvas>", "canvas id (cnv_…) or URL")
    .option("-o, --out <path>", "file to write (default: <id>.json)")
    .action(
      action(async (ctx, ref: string, opts: { out?: string }) => {
        const { id } = parseRef(ref, "canvas");
        const row = await ctx.api.get<Canvas>(`/canvases/${id}`);
        const path = opts.out ?? `${id}.json`;
        await writeFile(
          path,
          `${JSON.stringify(row.document ?? {}, null, 2)}\n`,
        );
        emit(
          { ...item(ctx, "canvas", row), file: path },
          (d) => `Saved “${d.title}” to ${d.file}`,
        );
      }),
    );

  canvas
    .command("push")
    .description("Replace a canvas with canvas JSON (from `canvas pull`)")
    .argument("<file>", 'canvas JSON ("-" for stdin)')
    .requiredOption("--id <canvas>", "canvas to update")
    .action(
      action(async (ctx, file: string, opts: { id: string }) => {
        const { id } = parseRef(opts.id, "canvas");
        const document = parseCanvasJson((await readContent({ file })) ?? "");
        const row = await ctx.api.patch<Canvas>(`/canvases/${id}`, {
          document,
        });
        emit(item(ctx, "canvas", row), (i) => `Updated ${describeItem(i)}`);
      }),
    );

  registerCanvasImage(canvas);
}
