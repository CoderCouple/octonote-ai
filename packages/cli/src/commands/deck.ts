import { writeFile } from "node:fs/promises";
import type { Command } from "commander";
import { usage } from "../core/errors.js";
import { readContent } from "../core/input.js";
import { emit } from "../core/output.js";
import { KIND_NAME, parseRef } from "../core/refs.js";
import { describeItem, item, setPublished } from "../core/resources.js";
import { placement } from "../core/folders.js";
import { folderOption, notebookAlias, projectOption, projectRef } from "../core/options.js";
import { action } from "../core/run.js";
import { dimUrl } from "../core/terminal-markdown.js";

interface Deck {
  id: string;
  title: string;
  projectId: string | null;
  updatedAt: string;
  document?: unknown;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Block = Record<string, any>;
interface Element {
  kind: string;
  role?: string;
  blocks?: Block[];
  shape?: string;
  canvasId?: string;
}
interface Slide {
  elements?: Element[];
  animations?: { trigger?: string }[];
  notes: string;
  hidden?: boolean;
  transition?: string;
}

const text = (b: Block | undefined): string =>
  b && Array.isArray(b.content) ? b.content.map((c: Block) => c?.text ?? (Array.isArray(c?.content) ? c.content.map((x: Block) => x?.text ?? "").join("") : "")).join("") : "";

/** What an object is, in a word: a block's interactive kind, or its own kind. */
function kindOf(e: Element): string {
  if (e.kind === "text") return "text";
  if (e.kind === "block") {
    const b = e.blocks?.[0];
    return b?.type === "interactive" ? String(b.props?.kind ?? "block") : b?.type === "manimVideo" ? "video" : String(b?.type ?? "block");
  }
  return e.kind === "shape" ? `shape:${e.shape ?? "rect"}` : e.kind;
}

/** A slide's title: its title box, else the first text box with a heading. */
function titleOf(s: Slide): string {
  const texts = (s.elements ?? []).filter((e) => e.kind === "text");
  const box = texts.find((t) => t.role === "title") ?? texts.find((t) => (t.blocks ?? []).some((b) => b.type === "heading"));
  return text(box?.blocks?.find((b) => b.type === "heading") ?? box?.blocks?.find((b) => text(b).trim())).trim();
}

/** A deck as an outline agents can read: each slide's title, objects, clicks and notes. */
export function deckOutline(document: unknown) {
  const slides: Slide[] = Array.isArray((document as { slides?: unknown } | null)?.slides) ? (document as { slides: Slide[] }).slides : [];
  const d = (document ?? {}) as { theme?: string; aspect?: string; transition?: string };
  return {
    theme: d.theme ?? "paper",
    aspect: d.aspect ?? "16:9",
    transition: d.transition ?? "fade",
    slides: slides.map((s, i) => {
      const clicks = (s.animations ?? []).filter((a) => a.trigger === "click").length;
      const canvas = (s.elements ?? []).find((e) => e.kind === "canvas")?.canvasId;
      return {
        n: i + 1,
        title: titleOf(s),
        objects: (s.elements ?? []).map(kindOf),
        ...(canvas ? { canvas } : {}),
        ...(clicks ? { clicks } : {}),
        ...(s.transition ? { transition: s.transition } : {}),
        ...(s.hidden ? { hidden: true } : {}),
        notes: s.notes ?? "",
      };
    }),
  };
}

function renderOutline(title: string, outline: ReturnType<typeof deckOutline>): string {
  const lines = [`${title || "Untitled deck"} — ${outline.slides.length} slides`];
  for (const s of outline.slides) {
    const extra = [...(s.objects.length ? [s.objects.join(", ")] : ["empty"]), ...(s.clicks ? [`${s.clicks} clicks`] : []), ...(s.hidden ? ["hidden"] : [])];
    lines.push(`${String(s.n).padStart(3)}. ${s.title || "(no title)"}  · ${extra.join(" · ")}`);
    if (s.notes) lines.push(`     notes: ${s.notes.split("\n")[0]!.slice(0, 90)}`);
  }
  return lines.join("\n");
}

/** Deck JSON from `deck pull`: `{ version: 1, slides: [...] }`. The API checks the rest. */
function parseDeckJson(raw: string): unknown {
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch {
    throw usage("That file isn't JSON.", "`deck push` takes deck JSON from `deck pull`; to write slides as markdown use `deck create --file`.");
  }
  const version = (doc as { version?: unknown } | null)?.version;
  if (!doc || typeof doc !== "object" || (version !== 1 && version !== 2) || !Array.isArray((doc as { slides?: unknown }).slides)) {
    throw usage("That JSON isn't an Octonote deck (it needs a `version` and a `slides` list).", "Start from `deck pull <id>`.");
  }
  return doc;
}

const SPLIT = new Set(["heading", "divider"]);

export function registerDeck(program: Command) {
  addDeckCommands(
    program
      .command("deck")
      .description("Decks: write slides in markdown, or make them from a note, stack or project"),
  );
  // Decks used to be called presentations: keep the old command working, unlisted.
  addDeckCommands(
    program
      .command("presentation", { hidden: true })
      .description("Old name of `deck`"),
  );
}

function addDeckCommands(deck: Command) {
  deck
    .command("create")
    .description("Create a deck from slide markdown (--- between slides, ??? before a slide's notes), or empty")
    .argument("[title]", "title", "Untitled deck")
    .option("-f, --file <path>", 'slide markdown file ("-" for stdin)')
    .option("--stdin", "read slide markdown from stdin")
    .addOption(projectOption("put it in a project (id or exact name)"))
    .addOption(folderOption())
    .addOption(notebookAlias())
    .option("--publish", "publish it to the web and print the public URL")
    .action(
      action(async (ctx, title: string, opts: { file?: string; stdin?: boolean; project?: string; folder?: string; notebook?: string; publish?: boolean }) => {
        const markdown = await readContent({ file: opts.file, stdin: opts.stdin });
        if (markdown !== null && !markdown.trim()) throw usage("The slide markdown is empty.");
        const place = await placement(ctx, { project: projectRef(opts), folder: opts.folder });
        const ws = await ctx.workspaceId();
        const row = await ctx.api.post<Deck>(`/workspaces/${ws}/decks`, {
          title: title.slice(0, 120),
          ...place,
          ...(markdown ? { markdown } : {}),
        });
        const out = { ...item(ctx, "deck", row), slides: deckOutline(row.document).slides.length };
        if (opts.publish) out.publicUrl = (await setPublished(ctx, "deck", row.id, true)).publicUrl;
        emit(out, describeItem);
      }),
    );

  deck
    .command("from")
    .description("Make a deck from a note, stack or project (the original stays as it is)")
    .argument("<source>", "note (pag_…), stack (stk_… / prj_…) or project (ntb_…) id or URL")
    .option("--split <at>", "a new slide at each heading (H1/H2) or each divider (---)", "heading")
    .option("--keep-text", "keep paragraphs on the slides (default: they go to the presenter notes)")
    .option("--group-blocks", "keep a section's blocks on one slide (default: each block gets its own)")
    .option("--ai", "let AI design it: short points, the presenter notes, the blocks kept (uses the AI allowance; takes about half a minute)")
    .option("-t, --title <title>", "title (default: the source's)")
    .addOption(projectOption("put it in a project (default: the source's)"))
    .addOption(folderOption("put it in a folder of the project: id (fld_…) or path (with --project); default: the source's folder"))
    .addOption(notebookAlias())
    .option("--publish", "publish it to the web and print the public URL")
    .action(
      action(
        async (
          ctx,
          ref: string,
          opts: { split: string; keepText?: boolean; groupBlocks?: boolean; ai?: boolean; title?: string; project?: string; folder?: string; notebook?: string; publish?: boolean },
        ) => {
          const { kind, id } = parseRef(ref);
          if (kind !== "page" && kind !== "stack" && kind !== "project") throw usage(`A deck is made from a note, stack or project, not a ${KIND_NAME[kind]}.`);
          if (!SPLIT.has(opts.split)) throw usage(`Unknown --split "${opts.split}".`, "Use heading or divider.");
          const place = await placement(ctx, { project: projectRef(opts), folder: opts.folder });
          const ws = await ctx.workspaceId();
          // An AI design takes a while: allow it the time a model needs.
          const row = await ctx.api.post<Deck>(`/workspaces/${ws}/decks/from`, {
            source: { kind, id, split: opts.split },
            textToNotes: !opts.keepText,
            onePerSlide: !opts.groupBlocks,
            ...(opts.ai ? { design: "ai" } : {}),
            ...(opts.title ? { title: opts.title } : {}),
            ...place,
          }, opts.ai ? { timeoutMs: 180_000 } : undefined);
          const out = { ...item(ctx, "deck", row), slides: deckOutline(row.document).slides.length };
          if (opts.publish) out.publicUrl = (await setPublished(ctx, "deck", row.id, true)).publicUrl;
          emit(out, (d) => `${describeItem(d)}\n  ${d.slides} slides`);
        },
      ),
    );

  deck
    .command("show")
    .alias("read")
    .description("Print a deck as an outline: each slide's title, objects, clicks and notes")
    .argument("<deck>", "deck id (dck_…) or URL")
    .action(
      action(async (ctx, ref: string) => {
        const { id } = parseRef(ref, "deck");
        const row = await ctx.api.get<Deck>(`/decks/${id}`);
        const outline = deckOutline(row.document);
        emit({ ...item(ctx, "deck", row), ...outline }, (d) => `${renderOutline(d.title, outline)}\n\n${dimUrl(d.url)}`);
      }),
    );

  deck
    .command("pull")
    .description("Save a deck as JSON ({ version: 2, slides: [{ elements, animations, notes }] }) to edit and push back")
    .argument("<deck>", "deck id (dck_…) or URL")
    .option("-o, --out <path>", "file to write (default: <id>.json)")
    .action(
      action(async (ctx, ref: string, opts: { out?: string }) => {
        const { id } = parseRef(ref, "deck");
        const row = await ctx.api.get<Deck>(`/decks/${id}`);
        const path = opts.out ?? `${id}.json`;
        await writeFile(path, `${JSON.stringify(row.document ?? {}, null, 2)}\n`);
        emit({ ...item(ctx, "deck", row), file: path }, (d) => `Saved “${d.title}” to ${d.file}`);
      }),
    );

  deck
    .command("push")
    .description("Replace a deck with JSON from `deck pull` (checked before it's saved)")
    .argument("<file>", 'deck JSON ("-" for stdin)')
    .requiredOption("--id <deck>", "deck to update")
    .action(
      action(async (ctx, file: string, opts: { id: string }) => {
        const { id } = parseRef(opts.id, "deck");
        const document = parseDeckJson((await readContent({ file })) ?? "");
        const row = await ctx.api.patch<Deck>(`/decks/${id}`, { document });
        emit(item(ctx, "deck", row), (i) => `Updated ${describeItem(i)}`);
      }),
    );
}
