/**
 * Commands that work on any kind — the id says what it is (pag_ note /
 * cnv_ canvas / stk_ or prj_ stack / ntb_ project / dck_ deck): list,
 * search, open, move, delete, publish, share.
 */
import type { Command } from "commander";
import { resolveProject, type Ctx } from "../core/context.js";
import { usage } from "../core/errors.js";
import { openBrowser } from "../core/login.js";
import { emit, table } from "../core/output.js";
import { appUrl, KIND_NAME, parseRef, type Kind } from "../core/refs.js";
import {
  describeItem,
  item,
  setPublished,
  type Item,
} from "../core/resources.js";
import { resolveFolder } from "../core/folders.js";
import { folderOption, notebookAlias, projectOption, projectRef } from "../core/options.js";
import { action } from "../core/run.js";

interface Row {
  id: string;
  title?: string;
  name?: string;
  projectId?: string | null;
  folderId?: string | null;
  updatedAt: string;
  publishedAt?: string | null;
}

const LIST_PATH: Record<Kind, string> = {
  page: "pages",
  canvas: "canvases",
  stack: "stacks",
  project: "projects",
  deck: "decks",
};
/** --kind values: what people call each kind, plus the old names (split, notebook, presentation). */
const KIND_ALIASES: Record<string, Kind> = {
  note: "page",
  notes: "page",
  page: "page",
  canvas: "canvas",
  canvases: "canvas",
  stack: "stack",
  stacks: "stack",
  // Old name of stacks.
  split: "stack",
  splits: "stack",
  project: "project",
  projects: "project",
  folder: "project",
  folders: "project",
  // Old name of projects (folders).
  notebook: "project",
  notebooks: "project",
  deck: "deck",
  decks: "deck",
  // Old name of decks.
  presentation: "deck",
  presentations: "deck",
  slides: "deck",
};

export async function listAll(
  ctx: Ctx,
  kinds: Kind[],
): Promise<(Item & { published: boolean })[]> {
  const ws = await ctx.workspaceId();
  const lists = await Promise.all(
    kinds.map(async (kind) =>
      (await ctx.api.get<Row[]>(`/workspaces/${ws}/${LIST_PATH[kind]}`)).map(
        (r) => ({
          ...item(ctx, kind, r),
          published: Boolean(r.publishedAt),
        }),
      ),
    ),
  );
  return lists
    .flat()
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}

const listTable = (items: (Item & { published: boolean })[]) =>
  table(
    items.map((i) => ({
      kind: i.kind,
      id: i.id,
      title: i.title.length > 48 ? `${i.title.slice(0, 47)}…` : i.title,
      updated: (i.updatedAt ?? "").slice(0, 10),
      public: i.published ? "yes" : "",
    })),
    ["kind", "id", "title", "updated", "public"],
  );

export const ROUTE: Record<Kind, string> = {
  page: "pages",
  canvas: "canvases",
  stack: "stacks",
  project: "projects",
  deck: "decks",
};

/** The project an item is in now (for a folder path given without --project). */
async function currentProject(ctx: Ctx, kind: Kind, id: string): Promise<string> {
  const row = await ctx.api.get<{ projectId?: string | null }>(`/${ROUTE[kind]}/${id}`);
  if (!row.projectId)
    throw usage(
      `That ${KIND_NAME[kind]} isn't in a project yet.`,
      "Pass --project too, or use the folder's id (fld_…).",
    );
  return row.projectId;
}

export function registerItems(program: Command) {
  program
    .command("list")
    .alias("ls")
    .description("List notes, canvases, stacks, projects and decks (newest first)")
    .option(
      "-k, --kind <kind>",
      "only this kind: note | canvas | stack | project | deck",
    )
    .addOption(projectOption("only what's inside this project (id or exact name)"))
    .addOption(folderOption('only what\'s directly in this folder of the project: id (fld_…) or path (with --project; "/" is its top level)'))
    .addOption(notebookAlias())
    .action(
      action(async (ctx, opts: { kind?: string; project?: string; folder?: string; notebook?: string }) => {
        const only = opts.kind
          ? KIND_ALIASES[opts.kind.toLowerCase()]
          : undefined;
        if (opts.kind && !only)
          throw usage(
            `Unknown kind "${opts.kind}".`,
            "Use note, canvas, stack, project or deck.",
          );
        const project = projectRef(opts);
        if (project || opts.folder !== undefined) {
          const where =
            opts.folder !== undefined
              ? await resolveFolder(ctx, opts.folder, { project })
              : { projectId: (await resolveProject(ctx, project!)).id, folder: undefined };
          const c = await ctx.api.get<{
            notes: Row[];
            canvases: Row[];
            stacks: Row[];
            decks?: Row[];
          }>(`/projects/${where.projectId}`);
          const items = [
            ...c.notes.map((r) => ({
              ...item(ctx, "page", r),
              published: Boolean(r.publishedAt),
            })),
            ...c.canvases.map((r) => ({
              ...item(ctx, "canvas", r),
              published: Boolean(r.publishedAt),
            })),
            ...(c.stacks ?? []).map((r) => ({
              ...item(ctx, "stack", r),
              published: Boolean(r.publishedAt),
            })),
            ...(c.decks ?? []).map((r) => ({
              ...item(ctx, "deck", r),
              published: Boolean(r.publishedAt),
            })),
          ]
            .filter((i) => !only || i.kind === KIND_NAME[only])
            .filter((i) => where.folder === undefined || (i.folderId ?? null) === (where.folder?.id ?? null));
          return emit(items, listTable);
        }
        emit(
          await listAll(
            ctx,
            only ? [only] : ["page", "canvas", "stack", "project", "deck"],
          ),
          listTable,
        );
      }),
    );

  program
    .command("search")
    .description("Find notes, canvases, stacks, projects and decks by title")
    .argument("<query...>", "words to look for in titles")
    .action(
      action(async (ctx, words: string[]) => {
        const terms = words
          .join(" ")
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean);
        const all = await listAll(ctx, [
          "page",
          "canvas",
          "stack",
          "project",
          "deck",
        ]);
        emit(
          all.filter((i) =>
            terms.every((t) => i.title.toLowerCase().includes(t)),
          ),
          listTable,
        );
      }),
    );

  program
    .command("open")
    .description(
      "Print the app link for an item (and open it when run in a terminal)",
    )
    .argument("<id>", "any Octonote id or URL")
    .action(
      action(async (ctx, ref: string) => {
        const { kind, id } = parseRef(ref);
        const url = appUrl(ctx.config.webUrl, kind, id);
        if (process.stdout.isTTY) openBrowser(url);
        emit({ kind: KIND_NAME[kind], id, url }, (d) => d.url);
      }),
    );

  program
    .command("move")
    .description(
      "Move a note, canvas, stack or deck into a project and/or one of its folders (or out with --out)",
    )
    .argument("<id>", "note, canvas, stack or deck id")
    .addOption(projectOption("target project (id or exact name)"))
    .addOption(
      folderOption(
        'target folder: id (fld_…) or path like "Q1/Research" (in --project, else the item\'s own project); "/" is the project\'s top level',
      ),
    )
    .addOption(notebookAlias())
    .option("--out", "take it out of its project")
    .action(
      action(
        async (
          ctx,
          ref: string,
          opts: { project?: string; folder?: string; notebook?: string; out?: boolean },
        ) => {
          if (ref.trim().startsWith("fld_"))
            throw usage("That's a folder.", "Use `octonote folder move <folder> --parent <folder|/>`.");
          const { kind, id } = parseRef(ref);
          if (kind === "project")
            throw usage("Projects can't go inside projects.");
          const project = projectRef(opts);
          if (opts.out && (project || opts.folder !== undefined))
            throw usage("--out takes it out of its project: don't combine it with --project or --folder.");
          if (!project && !opts.out && opts.folder === undefined)
            throw usage("Where to?", "Pass --project <name|id>, --folder <id|path> or --out.");
          let body: { projectId: string | null; folderId?: string | null };
          if (opts.out) body = { projectId: null };
          else if (opts.folder !== undefined) {
            // A path without --project is a folder of the item's own project.
            const projectId =
              project || opts.folder.trim().startsWith("fld_")
                ? undefined
                : await currentProject(ctx, kind, id);
            const where = await resolveFolder(ctx, opts.folder, { project, projectId });
            body = { projectId: where.projectId, folderId: where.folder?.id ?? null };
          } else body = { projectId: (await resolveProject(ctx, project!)).id };
          const row = await ctx.api.post<Row>(`/${ROUTE[kind]}/${id}/move`, body);
          emit(item(ctx, kind, row), (i) => `Moved ${describeItem(i)}`);
        },
      ),
    );

  program
    .command("rename")
    .description("Rename a note, canvas, stack, project or deck")
    .argument("<id>", "any Octonote id")
    .argument("<name>", "new name")
    .action(
      action(async (ctx, ref: string, name: string) => {
        const { kind, id } = parseRef(ref);
        // Notes, canvases and decks have a title; stacks and projects a name.
        const field = kind === "page" || kind === "canvas" || kind === "deck" ? "title" : "name";
        const row = await ctx.api.patch<Row>(`/${ROUTE[kind]}/${id}`, {
          [field]: name.slice(0, 120),
        });
        emit(item(ctx, kind, row), (i) => `Renamed ${describeItem(i)}`);
      }),
    );

  program
    .command("delete")
    .alias("rm")
    .description(
      "Delete a note, canvas, stack, project or deck (a project's contents move to the top level)",
    )
    .argument("<id>", "any Octonote id")
    .option(
      "-y, --yes",
      "required: confirms the delete (agents: only when the user asked)",
    )
    .action(
      action(async (ctx, ref: string, opts: { yes?: boolean }) => {
        const { kind, id } = parseRef(ref);
        if (!opts.yes)
          throw usage(
            `Deleting ${KIND_NAME[kind]} ${id} needs --yes.`,
            "Deleted items can't be restored from the CLI.",
          );
        await ctx.api.delete(`/${ROUTE[kind]}/${id}`);
        emit(
          { kind: KIND_NAME[kind], id, deleted: true },
          () => `Deleted ${KIND_NAME[kind]} ${id}`,
        );
      }),
    );

  for (const [name, published] of [
    ["publish", true],
    ["unpublish", false],
  ] as const) {
    program
      .command(name)
      .description(
        published
          ? "Publish to the web; prints the public URL"
          : "Stop publishing to the web",
      )
      .argument("<id>", "any Octonote id")
      .action(
        action(async (ctx, ref: string) => {
          // A figure publishes by itself; its canvas stays private.
          if (ref.startsWith("fig_")) {
            const path = `/figures/${ref}/publish`;
            const figure = await (published
              ? ctx.api.post<{ url: string }>(path, {})
              : ctx.api.delete<{ url: string }>(path));
            emit(
              { kind: "figure", id: ref, published, publicUrl: published ? figure.url : null },
              (d) => (d.published ? `Published: ${d.publicUrl}` : `Unpublished figure ${d.id}`),
            );
            return;
          }
          const { kind, id } = parseRef(ref);
          const state = await setPublished(ctx, kind, id, published);
          emit(
            {
              kind: KIND_NAME[kind],
              id,
              published: state.published,
              publicUrl: state.publicUrl,
            },
            (d) =>
              d.published
                ? `Published: ${d.publicUrl}`
                : `Unpublished ${d.kind} ${d.id}`,
          );
        }),
      );
  }

  program
    .command("share")
    .description("Share with a person by email, or set who can open the link")
    .argument("<id>", "any Octonote id")
    .option(
      "-e, --email <email>",
      "invite this person (they get an email; non-users join on sign-up)",
    )
    .option("-r, --role <role>", "viewer | editor", "viewer")
    .option("--link <access>", "anyone with the link: off | view | edit")
    .action(
      action(
        async (
          ctx,
          ref: string,
          opts: { email?: string; role: string; link?: string },
        ) => {
          const { kind, id } = parseRef(ref);
          const role =
            opts.role === "editor"
              ? "editor"
              : opts.role === "viewer"
                ? "viewer"
                : null;
          if (!role)
            throw usage(
              `Unknown role "${opts.role}".`,
              "Use viewer or editor.",
            );
          if (!opts.email && !opts.link)
            throw usage(
              "Share with whom?",
              "Pass --email <address> and/or --link off|view|edit.",
            );
          const result: Record<string, unknown> = {
            kind: KIND_NAME[kind],
            id,
            url: appUrl(ctx.config.webUrl, kind, id),
          };
          if (opts.link) {
            const map: Record<
              string,
              { linkAccess: string; linkRole: string }
            > = {
              off: { linkAccess: "restricted", linkRole: "viewer" },
              view: { linkAccess: "anyone_with_link", linkRole: "viewer" },
              edit: { linkAccess: "anyone_with_link", linkRole: "editor" },
            };
            const body = map[opts.link];
            if (!body)
              throw usage(
                `Unknown --link "${opts.link}".`,
                "Use off, view or edit.",
              );
            await ctx.api.put(`/${kind}/${id}/general-access`, body);
            result.link = opts.link;
          }
          if (opts.email) {
            const share = await ctx.api.post<{ emailSent?: boolean }>(
              "/shares",
              {
                resourceKind: kind,
                resourceId: id,
                email: opts.email,
                role,
              },
            );
            result.invited = {
              email: opts.email.toLowerCase(),
              role,
              emailSent: share.emailSent ?? false,
            };
          }
          emit(result, (d) =>
            [
              d.link ? `Link access: ${d.link}` : "",
              d.invited
                ? `Invited ${(d.invited as { email: string }).email} as ${role}`
                : "",
              `${d.url}`,
            ]
              .filter(Boolean)
              .join("\n"),
          );
        },
      ),
    );
}
