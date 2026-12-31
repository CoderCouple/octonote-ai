/**
 * The guide agents read — one source for `octonote guide`, the section
 * `octonote setup` writes into CLAUDE.md / AGENTS.md, and the Claude Code
 * skill. Keep it short and task-first: agents act on the first screen.
 */

/** Short pointer for CLAUDE.md / AGENTS.md (the full guide is one command away). */
export const PROJECT_SECTION = `## Octonote (notes & canvases)

The user keeps notes, diagrams (canvases), stacks (a note + a canvas side by side), projects (folders, with folders inside) and decks (slides) in Octonote. Use the \`octonote\` CLI to read and write them — never ask the user to copy-paste.

- Run \`octonote guide\` once per session before using it; \`octonote <command> --help\` for details.
- Write notes as markdown files (mermaid, \`$math$\`, code and tables work); draw diagrams in octodraw diagram code (\`--from-diagram\`, syntax: \`octonote canvas syntax\`) for polished canvases with icons, groups and colours; fall back to mermaid (\`--from-mermaid\`) only when diagram code can't express it.
- Output is JSON when piped: read \`id\`, \`url\` and \`publicUrl\` from it, and always give the user the link.
- Only publish, share or delete when the user asked to.
`;

export const AGENT_GUIDE = `# Octonote CLI — guide for agents

Octonote holds the user's **notes** (markdown documents), **canvases** (diagrams),
**stacks** (one note + one canvas, side by side), **projects** (folders that hold
notes, canvases, stacks and decks) and **decks** (slides that hold any note
block). A project is a folder, and can hold **folders** of its own (fld_…, up
to 10 levels) to arrange what's inside; a stack is one note and one canvas side
by side.
(Stacks used to be called splits / projects, projects notebooks and decks
presentations; old ids keep working.)
The \`octonote\` CLI is how you read and write them on the user's behalf.

## Rules
- Output is JSON when piped (force with --json). Errors print
  \`{"error":{"code","message","hint"}}\` and exit non-zero; branch on \`code\`.
- Never prompts. Content comes from --file <path>, --stdin, or "-" as the path.
- Every result has \`id\`, \`url\` (app link) and, once published, \`publicUrl\`.
  Give the user the link at the end.
- Ids carry their kind: pag_ note, cnv_ canvas, stk_ or prj_ stack (prj_ is
  the older form), ntb_ project, dck_ deck, fld_ folder. JSON \`kind\` says
  "note", "canvas", "stack", "project", "deck" or "folder"; an item's project
  is in \`projectId\` (ntb_…) and its folder in \`folderId\` (fld_…, null at
  the project's top level).
  Projects can also be named by exact name (--project "Architecture"), folders
  by their path inside the project (--folder "Q1/Research", "/" is the top level).
- Publish, share, invite or delete only when the user asked for it.
  \`delete\` requires --yes.
- Not signed in (code NOT_LOGGED_IN)? Ask the user to run \`octonote login\`
  (or set OCTONOTE_TOKEN). Don't try to sign in yourself.

## Write a note
  octonote note create "Title" --file doc.md [--project "Name"] [--publish]
  cat doc.md | octonote note create "Title" --stdin
Markdown → rich note: headings, lists, checklists, tables, code, quotes,
images (by URL), \`$inline math$\`, \`$$display math$$\`, and \`\`\`mermaid blocks
(rendered diagrams inside the note).
Live interactive blocks: a fence named after the kind holding JSON, e.g.
\`\`\`quiz {"questions":[…]} \`\`\`. Kinds: widget (sliders, formulas, charts),
infographic (key facts as cards, steps, stats, compare, timeline or bars),
flashcards, mcq, quiz, mindmap, matching, scene (animation), custom (sandboxed
HTML app). An invalid block is refused with the reason; fix it and retry.
Use the built-in kind whenever one fits, never custom: a mind map is a
\`\`\`mindmap block ({"nodes":[{"id","label","parent"?,"note"?}]}), a quiz a
\`\`\`quiz. Built-in blocks get every design and feature update; a custom app
stays exactly as written. Custom is only for a bespoke game or tool no kind covers.

## Read and edit a note
  octonote note show <id>                 # markdown to stdout
  octonote note pull <id> -o note.md      # file with front matter (keeps the id)
  # …edit note.md…
  octonote note push note.md              # replaces the note's content
  octonote note append <id> --text "- new item"   # or --file / --stdin
  octonote note rename <id> "New title"
If the note changed after you pulled it (the user typing, another agent), push
fails with STALE_REVISION: pull again and redo your edit on the fresh copy.
Use --force only when the user wants their copy to win. The user's open editor
shows your change live.

## Draw a canvas (diagram)
Write the diagram in **octodraw diagram code** — nodes with icons, nested
groups, colours and labelled arrows, laid out for you (the same language as
Insert → Diagram as Code in the app). Run \`octonote canvas syntax\` once for
the language, then:
  octonote canvas create "Video platform" --from-diagram system.diagram [--publish]
  octonote canvas redraw <id> --from-diagram system.diagram
For example:
  title Checkout
  direction right
  Shopper [icon: user]
  Backend [icon: aws] {
    API [icon: aws-lambda]
    Orders DB [icon: aws-dynamodb]
  }
  Shopper > API: places order
  API > Orders DB
Prefer it. Only when diagram code can't express something (a UML class
diagram, say) fall back to a mermaid **flowchart** or **class diagram**, laid
out as plain editable shapes:
  octonote canvas create "Login flow" --from-mermaid flow.mmd [--publish]
  octonote canvas redraw <id> --from-mermaid flow.mmd
Flowcharts: \`graph|flowchart TD|LR|BT|RL\`; nodes A[box] A(round) A([stadium])
A((circle)) A{decision} A[(database)] A{{hexagon}}; edges --> --- -.-> ==> <-->
with labels (A -->|yes| B or A -- yes --> B); chains; A & B --> C;
\`subgraph id [Title] … end\`.
Class diagrams: \`classDiagram\`; \`class A { +field / +method() }\`, \`A : +member\`,
\`<<interface>>\`, generics A~T~, relations <|-- *-- o-- --> ..> ..|> -- with
"1"/"*" cardinalities and \`: label\`, \`namespace N { … }\`.
Links (mermaid): \`click A href "https://…"\` makes a box open that page (canvases and
note diagrams alike) — point code boxes at the file and line on GitHub; in
diagram code use \`[link: https://…]\` on a node.
Other diagram types (sequence, state, ER, gantt…) can't be canvases — put
them in a note as a \`\`\`mermaid block instead.
Read one: \`octonote canvas show <id>\` gives its figures (with their source), words and connections.
Raw canvas JSON also works: \`canvas pull <id> -o c.json\` / \`canvas push c.json --id <id>\`.
It's \`{ "version": 1, "items": [...] }\`; items are shape (rectangle|ellipse|diamond,
text), sticky, text, line (start/end {x,y,item?}, startArrow, endArrow, dashed, text),
frame, code, image, icon, pen and figure, each with x, y, w, h.

## Stack = note + canvas side by side
  octonote stack create "Auth flow" --note auth.md --canvas-diagram auth.diagram \\
    [--view split|notes|canvas] [--project "Name"] [--publish]
  octonote stack show <id>       # JSON: ids of its note and canvas (edit them as above)
(--view split means readers first see both side by side.)

## Decks (slides)
Make slides from something that exists (the original stays as it is):
  octonote deck from <pag_|stk_|ntb_ id> [--split heading|divider] [--keep-text] [--group-blocks] [--publish]
  octonote deck from <id> --ai            # AI plans the slides (uses the AI allowance; only when asked)
A note splits at its H1/H2 headings (or at --- dividers): text on the left, the
section's block on the right; paragraphs move to the presenter notes unless
--keep-text. A stack adds a slide per canvas frame or figure; a project a
section per item. (--split means where slides break.)
Or write them as slide markdown — a line of --- between slides, a line of ???
before that slide's presenter notes, any note block (quiz, widget, mermaid,
maths…) on a slide:
  octonote deck create "Talk" --file talk.md [--project "Name"] [--publish]
Layouts follow the content: a lone heading is a title or section slide, text
with a block is text-and-block, a block alone fills the slide.
  octonote deck show <id>                 # outline: each slide's title, objects, clicks, notes
  octonote deck pull <id> -o deck.json    # raw JSON → edit → push back. Version 2: each slide has
  octonote deck push deck.json --id <id>  #   elements (text|block|image|shape|canvas at x,y,w,h on
                                          #   960×540) and animations (in|emphasis|out; click|with|after)
Presenting is done in the app (Present, presenter view); give the user the link.

## Organise in projects and folders
  octonote project list | create "Name" | show "Name"   # show lists what's inside, with the folder tree
  octonote list [--kind note|canvas|stack|project|deck] [--project "Name" [--folder "Q1"]]
  octonote search <words>                 # by title
  octonote rename <id> "New name"         # any note, canvas, stack, project or deck
  octonote move <id> --project "Name"     # or --out
  octonote move <id> --folder "Q1/Research"   # a folder of its project ("/" = top level; add --project to change project)
  octonote delete <id> --yes
Folders inside a project (up to 10 levels; they only arrange — sharing and
publishing stay on the project, and everything in its folders follows it):
  octonote folder list --project "Name"
  octonote folder create "Q1/Research" --project "Name"   # makes Q1 too if missing; or --parent <folder>
  octonote folder rename <fld_…|path> "New name" [--project "Name"]
  octonote folder move <fld_…|path> --parent <folder> | --top [--project "Name"]
  octonote folder delete <fld_…|path> --yes    # what's inside moves up a level; nothing is deleted
Every create (note, canvas, stack, deck) takes --folder too.

## Work on a project as local files
  octonote sync "Name" [dir]          # default dir ~/Octonote/<project>; --watch keeps it running
The folder mirrors the project: folders are directories, a note is
\`<title>.md\` (front matter: octonote id + revision), a canvas
\`<title>.canvas.json\` (octodraw JSON), a deck \`<title>.deck.json\`, a stack a
directory with note.md + canvas.canvas.json + .stack. Edit the files, then sync
again: edits are pushed, online changes pulled, new files become items in the
folder they're in, renames/moves follow both ways. Deletes are only reported.
Changed in both places → \`conflicts\` in the JSON and exit code 1: the online
version is in "<name> (online).md"; merge it into the file, delete the
"(online)" file, sync again. Never delete .octonote/ (it maps files to items;
it's never committed). Symbolic links are never followed (SYMLINK_SKIPPED).
--git commits each sync (on by default in a git repo), staging only the files
that sync wrote or moved.

## Publish and share
  octonote publish <id>        # → publicUrl (a public, read-only page)
  octonote unpublish <id>
  octonote publish fig_…       # one canvas figure by itself; its canvas stays private
  octonote share <id> --email person@example.com --role viewer|editor   # again to change a role
  octonote share <id> --link view|edit|off   # anyone with the app link
  octonote access <id>         # who can open it, the link setting, published or not
  octonote unshare <id> --email person@example.com
  octonote shared              # what others shared with the user
Publishing a project publishes everything inside it.

## Collections (clips → a cited note)
A collection (clc_…) holds clips (clp_…): passages from AI chats, the web or
anywhere, in order. Composing writes one note from only those clips, with
every sentence cited to its clip.
  octonote collection list | show <id> | create "Name" | rename <id> "Name"
  octonote clip add <collection> --text "…" [--source-url <url> --source-title "…"]   # or --file / --stdin
  octonote clip edit <clip> --text "…"  |  octonote clip rm <clip>
  octonote collection order <collection> <clip> <clip>…
  octonote collection compose <collection> --mode summary|report|comparison|study_notes|outline|faq|article|brief|flashcards|custom \\
    [--instructions "…"] [--title "…"] [--save [--project "Name"]]
compose prints the draft (and any sentence the clips don't fully support);
--save makes it a note and returns its link.

## Make things with AI
These use the user's AI allowance: run them when the user asks for
AI-made content. Writing a note yourself (note create) costs nothing.
  octonote generate "explain backpropagation, with a quiz" [--project "Name"]   # → a new note
  octonote studio create --kind mindmap|flashcards|quiz|mcq|matching|infographic|widget|text \\
    (--text "…" | --file f.txt | --url <url> | --from <note id> | --pdf f.pdf) [--project "Name"] --wait
  # interactive components (Interactivity); "octonote interactive" works too
  octonote studio list | show <id> | retry <id> --wait | add-to-note <id> [--note <id>]
  octonote studio publish <id>        # → publicUrl
  octonote video create "how attention works" [--portrait] [--note <id>] [--wait]
  octonote video show <id> [--wait]   # progress, then its link and chapters
A video takes several minutes. With --note it goes into the note at once and
shows its progress there; or add it yourself as \`\`\`video {"videoId":"vid_…"} \`\`\`.

## Pictures and files
  octonote canvas image <canvas|stack> -o diagram.png
  octonote figure list [--canvas <id>] | show <fig> | download <fig> -o fig.png
  octonote note export <id> -o note.md    # same as note pull

## What changed
  octonote recent                         # what the user edited lately
  octonote activity [--item <id>] [--limit 50]

## Terminals from the browser
\`octonote connect [--dir <path>]\` lets the user open terminals on this computer
from octonote.ai (a shell, or claude / codex / gemini). It runs until Ctrl+C
and only the user starts it: never run it yourself (it refuses to start from
an agent, code AGENT_NOT_ALLOWED). Inside such a terminal OCTONOTE_TOKEN and
OCTONOTE_API_URL are already set (no login needed), OCTONOTE_PROJECT holds the
project it was opened from (ntb_…; pass it as --project "$OCTONOTE_PROJECT" so
new notes land there) and OCTONOTE_AGENT names the agent.

## Account
  octonote whoami | workspace list | workspace use <name|id> | logout
  octonote account rename "Full Name"     # display name (author on published pages)
`;

/** Claude Code skill file (.claude/skills/octonote/SKILL.md). */
export const CLAUDE_SKILL = `---
name: octonote
description: Read and write the user's Octonote notes, canvases (diagrams), stacks (note + canvas side by side), projects (folders) and decks (slides) with the octonote CLI — create notes from markdown, draw polished diagrams from diagram code, publish and share them. Use when the user mentions Octonote, their notes, stacks, projects or decks, or asks to document, diagram, write up or publish something there.
---

${AGENT_GUIDE}`;
