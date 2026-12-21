/**
 * The folder option every command shares. Folders are called projects now
 * (they were notebooks): `--project` is the name, `-n, --notebook` still
 * works for older scripts and agents but is hidden from help.
 */
import { Option } from "commander";

export function projectOption(description: string): Option {
  return new Option("-p, --project <project>", description);
}

/** Old name of --project, kept working but hidden. */
export function notebookAlias(): Option {
  return new Option("-n, --notebook <project>", "old name of --project").hideHelp();
}

/** The folder named by --project or its old name --notebook. */
export function projectRef(opts: {
  project?: string;
  notebook?: string;
}): string | undefined {
  return opts.project ?? opts.notebook;
}

/** A folder inside the project: id (fld_…), or path ("Q1/Research") with --project. */
export function folderOption(description = 'put it in a folder of the project: id (fld_…) or path like "Q1/Research" (with --project)'): Option {
  return new Option("--folder <folder>", description);
}
