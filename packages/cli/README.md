# @octonote/cli

`octonote` — Octonote from your terminal, built for **AI agents** (Claude Code,
Codex) as much as for people. Write notes from markdown, draw canvases from
mermaid flowcharts, put a note and a canvas side by side in a stack, make
slide decks, organise everything in projects (folders), publish and share — all
through the same API the app uses, with your permissions.

```bash
npm i -g @octonote/cli && octonote   # installs, then shows getting started
octonote login                 # opens the browser; click Authorize
octonote setup claude          # or: octonote setup codex — teaches your agent
```

Full docs — every command, Claude Code & Codex setup, troubleshooting:
**https://octonote.ai/cli**

Then just ask your agent: *“Write up the auth flow in my Architecture project,
with a diagram, and publish it.”*

## For agents

`octonote guide` prints everything an agent needs in one read. In short:

- JSON output when piped; errors are `{"error":{"code","message","hint"}}`
  with a non-zero exit code (2 usage, 3 not signed in, 4 not found, 5 plan
  limit, 6 network).
- Never prompts. Content comes from `--file`, `--stdin` or `-`.
- Every result carries `id`, `url` and (once published) `publicUrl`.

## Commands

```
octonote login | logout | whoami | workspace list|use | token list|revoke
octonote note create|show|pull|push|append|rename
octonote canvas create [--from-mermaid f.mmd | --file c.json] | redraw | pull | push
octonote stack create <name> --note doc.md --canvas-mermaid flow.mmd | show
octonote deck create|from|show|pull|push
octonote project list|create|show          # projects are folders
octonote folder list|create|rename|move|delete   # folders inside a project (--folder "Q1/Research" on creates and move)
octonote sync <project> [dir] [--watch] [--git]  # a project as a local folder, both ways (default ~/Octonote/<project>)
octonote list | search | open | move | delete --yes
octonote publish | unpublish | share --email … --role viewer|editor | share --link view|edit|off
octonote guide | setup claude|codex|gemini [--global] [--skill]
octonote connect [--dir ~/code]            # open terminals here from octonote.ai; Ctrl+C stops
```

`octonote connect` needs `node-pty`, an optional dependency with prebuilt
binaries for macOS and Windows (elsewhere it builds with a C++ toolchain).
Without it every other command still works, and `connect` says
`PTY_UNAVAILABLE`.

## Upgrading from 0.x

1.0 renames three things (existing ids keep working):

- **Stacks** are one note + one canvas side by side — they used to be called
  splits, and before that projects. New ids are `stk_…`; older `prj_…` ids
  are stacks too. `octonote stack create|show` (`octonote split …` still
  works). The old `octonote project create … --note/--canvas-*/--view` and
  `project show prj_…` still make and show stacks, with a warning on stderr.
- **Projects** are folders (ids `ntb_…`) — they were called notebooks.
  `octonote project list|create|show`; every `--notebook` option is now
  `--project`. `octonote notebook …` and `--notebook` / `-n` still work.
- **Decks** are slides — they were called presentations.
  `octonote deck …` (`octonote presentation …` still works).
- JSON `kind` is `"stack"`, `"project"` or `"deck"`, and an item's folder is
  in `projectId`; `list --kind` takes `stack`, `project` and `deck` (the old
  words still work). The CLI talks to the API's `/stacks` and `/projects`
  routes, so use 1.0 with the current API.

## Without a browser (CI, cloud agents)

Create a token in **Settings → CLI & agents → Create token** and set it as
`OCTONOTE_TOKEN`. Tokens can do what you can do in the app, except create
more tokens or delete your account; revoke them any time in Settings.

| Variable | Default |
|---|---|
| `OCTONOTE_TOKEN` | sign-in from `octonote login` |
| `OCTONOTE_WORKSPACE` | the workspace you own |
| `OCTONOTE_API_URL` / `OCTONOTE_WEB_URL` | hosted Octonote |
| `OCTONOTE_CONFIG_DIR` | `~/.octonote` |
