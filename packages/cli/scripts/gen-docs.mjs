#!/usr/bin/env node
// Writes the CLI reference pages of docs.octonote.ai (docs/cli/reference/*.mdx)
// and the agent guide page (docs/agents/agent-guide.mdx) from reference.json,
// which gen-reference.mjs reads from the built CLI. Runs in the package's
// build, so the docs can't drift from the CLI. `--check` exits 1 if stale.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const ref = JSON.parse(
  readFileSync(path.join(root, "apps/web/src/app/(marketing)/cli/_data/reference.json"), "utf8"),
);

/** One page per group, in sidebar order (docs.json lists the same slugs). */
const GROUPS = [
  {
    slug: "account",
    title: "Account",
    blurb: "Sign in, pick a workspace, manage tokens.",
    match: (n) => /^(login|logout|whoami|account |workspace |token )/.test(n),
    example: `octonote login
octonote whoami
octonote account rename "Sam Lee"
octonote workspace use "Team"`,
  },
  {
    slug: "notes",
    title: "Notes",
    blurb: "Markdown in, rich notes out. Pull a note to a file, edit it, push it back.",
    match: (n) => n.startsWith("note "),
    example: `octonote note create "Plan" --file plan.md --project "Work" --publish
cat log.md | octonote note create "Build log" --stdin
octonote note pull pag_… -o plan.md     # edit plan.md…
octonote note push plan.md
octonote note append pag_… --text "- shipped the CLI"`,
  },
  {
    slug: "canvases",
    title: "Canvases",
    blurb: "Write a mermaid flowchart; Octonote lays it out as real, editable shapes.",
    match: (n) => n.startsWith("canvas "),
    example: `octonote canvas create "Login flow" --from-mermaid flow.mmd
octonote canvas redraw cnv_… --from-mermaid flow.mmd
octonote canvas pull cnv_… -o board.json   # raw canvas JSON (octodraw format)`,
  },
  {
    slug: "stacks",
    title: "Stacks",
    blurb: "A note and a canvas side by side, created in one command.",
    match: (n) => n.startsWith("stack "),
    example: `octonote stack create "Auth flow" --note auth.md --canvas-mermaid auth.mmd --publish
octonote stack show stk_…`,
  },
  {
    slug: "decks",
    title: "Decks",
    blurb:
      "Slides that hold any note block. Write them as slide markdown, or make them from a note, stack or project.",
    match: (n) => n.startsWith("deck "),
    example: `octonote deck from pag_…                      # or stk_… / ntb_…: the original stays as it is
octonote deck create "Talk" --file talk.md     # --- between slides, ??? before a slide's notes
octonote deck show dck_…                       # an outline of every slide`,
  },
  {
    slug: "projects",
    title: "Projects",
    blurb:
      "Folders for notes, canvases, stacks and decks, with folders of their own inside (up to 10 levels). Refer to a project by exact name or id, and to a folder by id or path.",
    match: (n) => n.startsWith("project ") || n.startsWith("folder ") || n === "sync",
    example: `octonote project create "Architecture"
octonote folder create "Q1/Research" --project "Architecture"   # makes Q1 too if missing
octonote note create "Plan" --file plan.md --project "Architecture" --folder "Q1/Research"
octonote move pag_… --folder "Q1"                                # a folder of its own project
octonote project show "Architecture"                             # items and the folder tree
octonote sync "Architecture" --watch                             # the project as files in ~/Octonote/Architecture`,
  },
  {
    slug: "organise",
    title: "Find & organise",
    blurb:
      "Works on any item. The id says what it is: pag_ note, cnv_ canvas, stk_ (or older prj_) stack, ntb_ project, dck_ deck (and fld_ for a folder inside a project).",
    match: (n) => ["list", "search", "open", "rename", "move", "delete", "recent", "activity"].includes(n),
    example: `octonote list --kind canvas
octonote search onboarding
octonote recent                        # what you edited lately
octonote activity --item pag_…         # its change history
octonote rename cnv_… "Login flow v2"
octonote move pag_… --project "Archive"
octonote delete cnv_… --yes`,
  },
  {
    slug: "sharing",
    title: "Publish & share",
    blurb: "Publish to a public page, or share with people. The same rules as the app.",
    match: (n) => ["publish", "unpublish", "share", "access", "unshare", "shared"].includes(n),
    example: `octonote publish pag_…                       # prints publicUrl
octonote share pag_… --email sam@example.com --role editor
octonote share pag_… --link view               # anyone with the link
octonote access pag_…                          # who can open it
octonote unshare pag_… --email sam@example.com`,
  },
  {
    slug: "collections",
    title: "Collections",
    blurb: "Clips from AI chats, the web or anywhere, kept in order, then composed into one note with every sentence cited.",
    match: (n) => n.startsWith("collection ") || n.startsWith("clip "),
    example: `octonote collection create "Solid-state batteries"
octonote clip add clc_… --text "…" --source-url https://…
octonote collection compose clc_… --mode report --save --project "Research"`,
  },
  {
    slug: "ai",
    title: "Make with AI",
    blurb: "Whole notes, Studio items (mind maps, flashcards, quizzes…) and explainer videos, made by Octonote's AI.",
    match: (n) => n === "generate" || n.startsWith("studio ") || n.startsWith("video "),
    example: `octonote generate "explain backpropagation, with a quiz" --project "ML"
octonote studio create --kind flashcards --url https://… --wait
octonote video create "how attention works" --note pag_… --wait`,
  },
  {
    slug: "figures",
    title: "Pictures",
    blurb: "Download a canvas or one of its figures as a PNG.",
    match: (n) => n.startsWith("figure "),
    example: `octonote canvas image cnv_… -o diagram.png
octonote figure list --canvas cnv_…
octonote figure download fig_… -o figure.png`,
  },
  {
    slug: "agents",
    title: "Agent setup",
    blurb:
      "Teach Claude Code, Codex or Gemini CLI to use Octonote, and open terminals on this computer from the browser.",
    match: (n) => ["guide", "setup", "connect"].includes(n),
    example: `octonote setup claude --skill
octonote setup codex
octonote setup gemini
octonote guide
octonote connect --dir ~/code     # Ctrl+C stops it`,
  },
];

const GENERATED = "{/* Generated by packages/cli/scripts/gen-docs.mjs from the CLI. Don't edit by hand. */}";

/** Text for MDX prose and table cells: no JSX, no table breaks. */
const md = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\{/g, "&#123;")
    .replace(/\}/g, "&#125;")
    .replace(/\|/g, "\\|");
const code = (s) => `<code>${md(s)}</code>`;

function usage(c) {
  const args = c.arguments.map((a) => {
    const n = `${a.name}${a.variadic ? "…" : ""}`;
    return a.required ? `<${n}>` : `[${n}]`;
  });
  return ["octonote", c.name, ...args, c.options.length ? "[options]" : ""].filter(Boolean).join(" ");
}

function command(c) {
  const lines = [`## ${c.name}`, "", md(c.description) + (c.aliases.length ? `${/[.!?]$/.test(c.description) ? "" : "."} Alias: ${c.aliases.map(code).join(", ")}.` : ""), "", "```bash", usage(c), "```"];
  const rows = [
    ...c.arguments.map((a) => [`<${a.name}>`, a.description, a.required ? "required" : a.default ? `default: ${a.default}` : "optional"]),
    ...c.options.map((o) => [o.flags, o.description, o.required ? "required" : o.default ? `default: ${o.default}` : ""]),
  ];
  if (rows.length) {
    lines.push("", "| Argument or option | What it does |", "| --- | --- |");
    for (const [name, text, extra] of rows) lines.push(`| ${code(name)} | ${md(text)}${extra ? ` (${md(extra)})` : ""} |`);
  }
  return lines.join("\n");
}

function page(g) {
  const cmds = ref.commands.filter((c) => g.match(c.name));
  return `---
title: "${g.title}"
description: "${g.blurb.replace(/"/g, '\\"')}"
---

${GENERATED}

\`\`\`bash
${g.example}
\`\`\`

${cmds.map(command).join("\n\n")}
`;
}

function overview() {
  const table = (opts) =>
    ["| Option | What it does |", "| --- | --- |", ...opts.map((o) => `| ${code(o.flags)} | ${md(o.description)} |`)].join("\n");
  return `---
title: "Command reference"
description: "Every command in octonote ${ref.version}, read from the CLI itself."
---

${GENERATED}

Add \`--help\` to any command in your terminal for the same details.

## Global options

These work with every command.

${table(ref.globalOptions)}

## Commands

| Command | What it does |
| --- | --- |
${GROUPS.flatMap((g) =>
  ref.commands
    .filter((c) => g.match(c.name))
    .map((c) => `| [${code(c.name)}](/cli/reference/${g.slug}#${c.name.replace(/\s+/g, "-")}) | ${md(c.description)} |`),
).join("\n")}
`;
}

function agentGuide() {
  const fence = (s) => "````markdown\n" + s.trimEnd() + "\n````";
  return `---
title: "What your agent reads"
description: "The exact text octonote setup adds to CLAUDE.md or AGENTS.md, and the full guide agents load."
---

${GENERATED}

## Added by \`octonote setup\`

\`octonote setup claude\` adds this section to \`CLAUDE.md\`, and \`octonote setup codex\` adds it to \`AGENTS.md\`.

${fence(ref.projectSection)}

## The full guide (\`octonote guide\`)

Agents run \`octonote guide\` once per session. With \`--skill\`, Claude Code also gets it as a skill.

${fence(ref.guide)}
`;
}

const files = {
  "docs/cli/reference/overview.mdx": overview(),
  ...Object.fromEntries(GROUPS.map((g) => [`docs/cli/reference/${g.slug}.mdx`, page(g)])),
  "docs/agents/agent-guide.mdx": agentGuide(),
};

// Every command must land on a page, or it would silently go missing from the docs.
const unplaced = ref.commands.filter((c) => !GROUPS.some((g) => g.match(c.name))).map((c) => c.name);
if (unplaced.length) {
  console.error(`gen-docs: no docs page for: ${unplaced.join(", ")} (add them to a group)`);
  process.exit(1);
}

if (process.argv.includes("--check")) {
  const stale = Object.entries(files).filter(([f, text]) => {
    try {
      return readFileSync(path.join(root, f), "utf8") !== text;
    } catch {
      return true;
    }
  });
  if (stale.length) {
    console.error(`Stale CLI docs: ${stale.map(([f]) => f).join(", ")}. Run pnpm --filter @octonote/cli build.`);
    process.exit(1);
  }
} else {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    writeFileSync(path.join(root, f), text);
  }
  console.log(`✓ CLI docs → docs/cli/reference (${GROUPS.length + 1} pages) + docs/agents/agent-guide.mdx`);
}
