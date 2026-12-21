/**
 * Folders inside a project (fld_…): list, create, rename, move, delete.
 * They only arrange a project's items and nest up to 10 levels; sharing
 * and publishing stay on the project. Name a folder by id or by its path
 * in the project ("Q1/Research", with --project). Deleting one moves what's
 * inside up a level, and needs --yes like every delete.
 */
import type { Command } from "commander";
import { resolveProject, type Ctx } from "../core/context.js";
import { usage } from "../core/errors.js";
import {
  flatten,
  folderOut,
  folderTree,
  listFolders,
  pathParts,
  resolveFolder,
  type FolderOut,
  type FolderRow,
} from "../core/folders.js";
import { notebookAlias, projectOption, projectRef } from "../core/options.js";
import { emit } from "../core/output.js";
import { action } from "../core/run.js";

type ProjectOpts = { project?: string; notebook?: string };

const describeFolder = (f: FolderOut) =>
  `folder “${f.path}” ${f.id}\n  ${f.url}`;

/** --project when the folder is a path; an id finds its own project. */
const where = (opts: ProjectOpts) => ({ project: projectRef(opts) });

async function refreshed(ctx: Ctx, f: FolderRow): Promise<FolderOut> {
  return folderOut(ctx, f, await listFolders(ctx, f.projectId));
}

function named(folder: FolderRow | null): FolderRow {
  if (!folder) throw usage("Name a folder, not the project's top level (/).");
  return folder;
}

export function registerFolder(program: Command) {
  const folder = program
    .command("folder")
    .description(
      "Folders inside a project: arrange its notes, canvases, stacks and decks (up to 10 levels)",
    );

  folder
    .command("list")
    .alias("ls")
    .description("List a project's folders as a tree (depth first)")
    .addOption(projectOption("the project (id or exact name)"))
    .addOption(notebookAlias())
    .action(
      action(async (ctx, opts: ProjectOpts) => {
        const ref = projectRef(opts);
        if (!ref) throw usage("Which project?", "Pass --project <id|name>.");
        const { id } = await resolveProject(ctx, ref);
        const all = await listFolders(ctx, id);
        const rows = flatten(folderTree(all)).map((f) =>
          folderOut(ctx, f, all),
        );
        emit(rows, (list) =>
          list.length
            ? list
                .map((f) => `${"  ".repeat(f.depth - 1)}▸ ${f.name}/  ${f.id}`)
                .join("\n")
            : "No folders in this project yet. `octonote folder create <name> --project <project>` makes one.",
        );
      }),
    );

  folder
    .command("create")
    .description(
      "Create a folder in a project, at its top level or inside --parent",
    )
    .argument(
      "<name>",
      'folder name; a path like "Q1/Research" also makes the missing folders on the way',
    )
    .addOption(projectOption("the project (id or exact name)"))
    .option(
      "--parent <folder>",
      'inside this folder: id (fld_…) or path like "Q1"',
    )
    .addOption(notebookAlias())
    .action(
      action(
        async (ctx, name: string, opts: ProjectOpts & { parent?: string }) => {
          const ref = projectRef(opts);
          const parentRef = opts.parent?.trim();
          if (!ref && !parentRef?.startsWith("fld_"))
            throw usage(
              "Which project?",
              "Pass --project <id|name> (or --parent <folder id>).",
            );
          const start = parentRef
            ? await resolveFolder(ctx, parentRef, { project: ref })
            : {
                projectId: (await resolveProject(ctx, ref!)).id,
                folder: null,
                folders: undefined,
              };
          const parts = pathParts(name);
          if (!parts.length) throw usage("The folder needs a name.");
          let all = start.folders ?? (await listFolders(ctx, start.projectId));
          let parent: FolderRow | null = start.folder;
          let made: FolderRow | null = null;
          for (const [i, part] of parts.entries()) {
            const last = i === parts.length - 1;
            const existing = all.filter(
              (f) =>
                f.parentId === (parent?.id ?? null) &&
                f.name.trim().toLowerCase() === part.toLowerCase(),
            );
            // Reuse the folders on the way; the last one is always new.
            if (!last && existing.length === 1) {
              parent = existing[0]!;
              continue;
            }
            made = await ctx.api.post<FolderRow>(
              `/projects/${start.projectId}/folders`,
              {
                name: part.slice(0, 120),
                parentId: parent?.id ?? null,
              },
            );
            all = [...all, made];
            parent = made;
          }
          emit(
            folderOut(ctx, made!, all),
            (f) => `Created ${describeFolder(f)}`,
          );
        },
      ),
    );

  folder
    .command("rename")
    .description("Rename a folder")
    .argument("<folder>", "folder id (fld_…) or path (with --project)")
    .argument("<name>", "new name")
    .addOption(projectOption("the project, when the folder is a path"))
    .addOption(notebookAlias())
    .action(
      action(async (ctx, ref: string, name: string, opts: ProjectOpts) => {
        const target = named(
          (await resolveFolder(ctx, ref, where(opts))).folder,
        );
        if (!name.trim()) throw usage("The folder needs a name.");
        const row = await ctx.api.patch<FolderRow>(`/folders/${target.id}`, {
          name: name.trim().slice(0, 120),
        });
        emit(await refreshed(ctx, row), (f) => `Renamed ${describeFolder(f)}`);
      }),
    );

  folder
    .command("move")
    .description(
      "Move a folder under another folder of the same project, or to its top level",
    )
    .argument("<folder>", "folder id (fld_…) or path (with --project)")
    .option(
      "--parent <folder>",
      'new parent: id (fld_…) or path; "/" is the project\'s top level',
    )
    .option("--top", "to the project's top level (same as --parent /)")
    .addOption(projectOption("the project, when a folder is a path"))
    .addOption(notebookAlias())
    .action(
      action(
        async (
          ctx,
          ref: string,
          opts: ProjectOpts & { parent?: string; top?: boolean },
        ) => {
          if (opts.parent === undefined && !opts.top)
            throw usage("Where to?", "Pass --parent <folder> or --top.");
          if (opts.parent !== undefined && opts.top)
            throw usage("Use one of --parent or --top.");
          const found = await resolveFolder(ctx, ref, where(opts));
          const target = named(found.folder);
          const parent = opts.top
            ? null
            : (
                await resolveFolder(ctx, opts.parent!, {
                  projectId: found.projectId,
                })
              ).folder;
          const row = await ctx.api.post<FolderRow>(
            `/folders/${target.id}/move`,
            { parentId: parent?.id ?? null },
          );
          emit(await refreshed(ctx, row), (f) => `Moved ${describeFolder(f)}`);
        },
      ),
    );

  folder
    .command("delete")
    .alias("rm")
    .description(
      "Delete a folder: its items and sub-folders move up a level (nothing inside is deleted)",
    )
    .argument("<folder>", "folder id (fld_…) or path (with --project)")
    .addOption(projectOption("the project, when the folder is a path"))
    .addOption(notebookAlias())
    .option(
      "-y, --yes",
      "required: confirms the delete (agents: only when the user asked)",
    )
    .action(
      action(
        async (ctx, ref: string, opts: ProjectOpts & { yes?: boolean }) => {
          if (!opts.yes)
            throw usage(
              `Deleting folder ${ref} needs --yes.`,
              "Its items and sub-folders move up a level; nothing inside is deleted.",
            );
          const found = await resolveFolder(ctx, ref, where(opts));
          const target = named(found.folder);
          await ctx.api.delete(`/folders/${target.id}`);
          emit(
            {
              kind: "folder",
              id: target.id,
              projectId: found.projectId,
              deleted: true,
            },
            () =>
              `Deleted folder ${target.id}; what was in it moved up a level`,
          );
        },
      ),
    );
}
