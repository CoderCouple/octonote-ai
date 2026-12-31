import { writeFile } from "node:fs/promises";
import type { Command } from "commander";
import { usage } from "../core/errors.js";
import { parseFrontMatter, withFrontMatter } from "../core/frontmatter.js";
import { readContent } from "../core/input.js";
import { emit } from "../core/output.js";
import { parseRef } from "../core/refs.js";
import { describeItem, item, setPublished } from "../core/resources.js";
import { placement } from "../core/folders.js";
import { folderOption, notebookAlias, projectOption, projectRef } from "../core/options.js";
import { action } from "../core/run.js";
import { renderNote } from "../core/terminal-items.js";
import { dimUrl } from "../core/terminal-markdown.js";

interface Page {
  id: string;
  title: string;
  projectId: string | null;
  updatedAt: string;
}

const contentOptions = (cmd: Command) =>
  cmd
    .option("-f, --file <path>", 'markdown file ("-" for stdin)')
    .option("--stdin", "read markdown from stdin");

export function registerNote(program: Command) {
  const note = program
    .command("note")
    .description("Notes: create, read and edit them as markdown");

  contentOptions(
    note
      .command("create")
      .description("Create a note, optionally filled from markdown")
      .argument(
        "[title]",
        "title (defaults to the file's front matter / first heading)",
      ),
  )
    .addOption(projectOption("put it in a project (id or exact name)"))
    .addOption(folderOption())
    .addOption(notebookAlias())
    .option("--publish", "publish it to the web and print the public URL")
    .action(
      action(
        async (
          ctx,
          titleArg: string | undefined,
          opts: {
            file?: string;
            stdin?: boolean;
            project?: string;
            folder?: string;
            notebook?: string;
            publish?: boolean;
          },
        ) => {
          const raw = await readContent(opts);
          const { data, body } = parseFrontMatter(raw ?? "");
          const title = (
            titleArg ??
            data.title ??
            body.match(/^#\s+(.+)$/m)?.[1] ??
            "Untitled"
          )
            .trim()
            .slice(0, 120);
          const place = await placement(ctx, { project: projectRef(opts), folder: opts.folder });
          const ws = await ctx.workspaceId();
          const page = await ctx.api.post<Page>(`/workspaces/${ws}/pages`, {
            title,
            ...place,
            ...(body.trim() ? { markdown: body } : {}),
          });
          const out = item(ctx, "page", page);
          if (opts.publish)
            out.publicUrl = (
              await setPublished(ctx, "page", page.id, true)
            ).publicUrl;
          emit(out, describeItem);
        },
      ),
    );

  note
    .command("show")
    .alias("read")
    .description("Print a note as markdown")
    .argument("<note>", "note id (pag_…) or URL")
    .action(
      action(async (ctx, ref: string) => {
        const { id } = parseRef(ref, "page");
        const md = await ctx.api.get<{
          id: string;
          title: string;
          markdown: string;
          updatedAt: string;
        }>(`/pages/${id}/markdown`);
        emit(
          { ...item(ctx, "page", md), markdown: md.markdown },
          (d) => `${renderNote(d.title, d.markdown)}\n\n${dimUrl(d.url)}`,
        );
      }),
    );

  note
    .command("pull")
    .alias("export")
    .description(
      "Save a note to a markdown file (with front matter, so `note push` knows which note it is)",
    )
    .argument("<note>", "note id (pag_…) or URL")
    .option("-o, --out <path>", "file to write (default: <id>.md)")
    .action(
      action(async (ctx, ref: string, opts: { out?: string }) => {
        const { id } = parseRef(ref, "page");
        const md = await ctx.api.get<{
          id: string;
          title: string;
          markdown: string;
          updatedAt: string;
          revision?: number;
        }>(`/pages/${id}/markdown`);
        const path = opts.out ?? `${id}.md`;
        await writeFile(
          path,
          withFrontMatter(
            {
              octonote: md.id,
              title: md.title,
              updatedAt: md.updatedAt,
              // `note push` refuses to overwrite changes made after this.
              ...(md.revision !== undefined ? { revision: String(md.revision) } : {}),
            },
            md.markdown,
          ),
        );
        emit(
          { ...item(ctx, "page", md), file: path },
          (d) => `Saved ${d.title ? `“${d.title}” ` : ""}to ${d.file}`,
        );
      }),
    );

  note
    .command("push")
    .description(
      "Replace a note's content with a markdown file (uses the file's front matter id, or --id)",
    )
    .argument("<file>", 'markdown file ("-" for stdin)')
    .option("--id <note>", "note to update (overrides the front matter)")
    .option("--force", "overwrite even if the note changed since it was pulled")
    .action(
      action(async (ctx, file: string, opts: { id?: string; force?: boolean }) => {
        const raw = (await readContent({ file })) ?? "";
        const { data, body } = parseFrontMatter(raw);
        const ref = opts.id ?? data.octonote;
        if (!ref)
          throw usage(
            "Which note? The file has no `octonote:` front matter.",
            "Pass --id pag_… or `note pull` the note first.",
          );
        const { id } = parseRef(ref, "page");
        // The front matter's revision guards the push (when it's about this note), unless --force.
        const base = Number(data.revision);
        const sameNote = !opts.id || (data.octonote ? parseRef(data.octonote, "page").id === id : false);
        const guarded = !opts.force && sameNote && Number.isInteger(base) && base > 0;
        const page = await ctx.api.put<Page & { revision?: number }>(`/pages/${id}/markdown`, {
          markdown: body,
          ...(data.title ? { title: data.title.slice(0, 120) } : {}),
          ...(guarded ? { baseRevision: base } : {}),
        });
        // Pushing again from the same file works: it's now at the new revision.
        if (file !== "-" && data.octonote && page.revision !== undefined) {
          await writeFile(file, withFrontMatter({ ...data, revision: String(page.revision), updatedAt: page.updatedAt }, body));
        }
        emit(item(ctx, "page", page), (i) => `Updated ${describeItem(i)}`);
      }),
    );

  contentOptions(
    note
      .command("append")
      .description("Add markdown to the end of a note")
      .argument("<note>", "note id (pag_…) or URL"),
  )
    .option("-t, --text <markdown>", "markdown given inline")
    .action(
      action(
        async (
          ctx,
          ref: string,
          opts: { file?: string; stdin?: boolean; text?: string },
        ) => {
          const { id } = parseRef(ref, "page");
          const markdown = opts.text ?? (await readContent(opts));
          if (!markdown?.trim())
            throw usage(
              "Nothing to append.",
              "Pass --text, --file or --stdin.",
            );
          const page = await ctx.api.post<Page>(
            `/pages/${id}/markdown/append`,
            { markdown },
          );
          emit(
            item(ctx, "page", page),
            (i) => `Appended to ${describeItem(i)}`,
          );
        },
      ),
    );

  note
    .command("rename")
    .description("Rename a note")
    .argument("<note>", "note id (pag_…)")
    .argument("<title>", "new title")
    .action(
      action(async (ctx, ref: string, title: string) => {
        const { id } = parseRef(ref, "page");
        const page = await ctx.api.patch<Page>(`/pages/${id}`, {
          title: title.slice(0, 120),
        });
        emit(item(ctx, "page", page), (i) => `Renamed ${describeItem(i)}`);
      }),
    );
}

