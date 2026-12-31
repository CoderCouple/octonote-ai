# Octonote desktop (`@octonote/desktop`)

The web app's `/ide` in an Electron window, plus **local terminals** (node-pty)
so Claude Code, Codex and Gemini run on this computer next to your notes and
canvases. The IDE page uses `window.octonoteDesktop` when it is present and the
terminal relay (`octonote connect`) when it isn't — same contract, see
`src/shared/contract.ts` and `apps/web/src/features/terminal/desktop-bridge.ts`.

macOS first; Windows (NSIS) and Linux (AppImage, deb) targets are declared.

## Commands

```bash
pnpm install                                   # also rebuilds node-pty for Electron (postinstall)
pnpm --filter @octonote/desktop dev            # build + open the app on OCTONOTE_WEB_URL (default https://octonote.ai)
OCTONOTE_WEB_URL=http://localhost:3000 pnpm --filter @octonote/desktop dev   # against the local web app
pnpm --filter @octonote/desktop test           # URL allowlist + terminal env tests (vitest)
pnpm --filter @octonote/desktop typecheck
pnpm --filter @octonote/desktop rebuild:native # node-pty for this Electron, by hand
pnpm --filter @octonote/desktop dist:mac       # dmg + zip in release/ (signed/notarized only with the env vars below)
```

`dist` builds every target the host can build. Release builds come from CI or a
signing Mac; never commit certificates or keys.

## Environment

| Variable | Where | What |
|---|---|---|
| `OCTONOTE_WEB_URL` | runtime | Web origin to load (https, or http on localhost). Default `https://octonote.ai`. |
| `OCTONOTE_AUTH_HOSTS` | runtime | Extra Supabase auth hosts allowed in the window (their `/auth/v1/` pages only), comma-separated (`*.example.com` works) — for another Supabase project. Local Supabase on 127.0.0.1 is allowed next to a local web app. |
| `OCTONOTE_TERMINAL_DIR` | runtime | Folder terminals start in. Default: the folder you started the app from (`INIT_CWD` under pnpm), else `~/Octonote/<project>` when synced, else home. Opening from the Dock starts in home. |
| `OCTONOTE_AUTO_UPDATE=1` | runtime | Turns on auto-update (packaged builds only). Off until the feed is hosted. |
| `OCTONOTE_UPDATE_URL` | build | electron-updater feed (generic provider). Default `https://octonote.ai/desktop/updates` (not hosted yet). |
| `CSC_LINK`, `CSC_KEY_PASSWORD` | build | Developer ID Application certificate (.p12) for signing. |
| `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` (or `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`) | build | Notarization. Without them the build isn't notarized. |

## Security model

- Renderer: `contextIsolation`, `sandbox`, no `nodeIntegration`, no webviews, no
  new windows. Device permissions are refused; only clipboard writes and
  fullscreen, and only for the web origin.
- **Only the IDE gets the bridge.** The preload exposes `window.octonoteDesktop`
  only when the page is `/ide` (or under it) on exactly the web origin, and main
  checks every IPC message again (main frame, URL still on `/ide`). Published
  pages (`/pub`), studio (`/s/`), figure (`/f/`) and marketing pages, which show
  other people's content, never get it. When `pushState` moves a page into or
  out of `/ide`, main loads that URL for real, so the bridge always matches the
  document (leaving the IDE ends its terminals).
- Navigation: the web origin and our Supabase auth server's `/auth/v1/` pages
  (`auth.octonote.ai`, the project's `supabase.co` host) load in the window —
  never other Supabase projects or Storage, which serve anyone's HTML. Every
  other link goes to the system browser, and only when it is http(s).
- **Social sign-in runs in the system browser** (Google refuses embedded
  browsers). When the login page navigates to Supabase's `/auth/v1/authorize`,
  main opens it in the browser with `redirect_to=octonote://auth/callback?next=…`
  (Supabase allows `octonote://**`). The deep link loads
  `<web>/auth/callback?code=…` in the window, which finishes the PKCE exchange
  with the verifier cookie only this window has — so a forged callback link
  can't sign the app into another account. Email code sign-in stays in the window.
- `octonote://` deep links map onto a short list of paths on the web origin
  (`/ide…`, `/workspace`, `/n/`, `/c/`, `/d/`, `/stack/`, `/project/`,
  `/auth/callback`), query kept, fragment always dropped. Never `/embed/enter`,
  `/support-enter`, `/admin-enter` or `/cli/connect`: any website can fire a
  deep link, and those take tokens from the fragment (login CSRF).
- Single instance: a second launch (or a deep link) focuses the running window.

## Terminals

- `open()` takes `{cols, rows, cwd?, command?, project?}`. `command` is one of
  `claude` / `codex` / `gemini` (anything else is refused) — run directly; with
  none, the user's `$SHELL` as a login shell.
- Working directory: `cwd` if it is an existing absolute directory, else
  `~/Octonote/<project name>` when that folder exists, else home.
- Environment: the app's own with the login shell's PATH (apps opened from the
  Dock get a bare PATH), minus `ELECTRON_*` / `NODE_OPTIONS`, plus
  `TERM=xterm-256color`, `OCTONOTE_PROJECT=<project id>` and
  `OCTONOTE_AGENT=<command>`. The app never reads the CLI token: the `octonote`
  CLI picks it up from its own config after `octonote login`.
- At most 8 sessions (opens that race each hold a slot while they wait for the
  login shell's PATH). Input goes to the pty in pieces of at most 64 KB, so a
  large paste arrives whole; writes over 4 MB are refused.
  Sessions belong to the window that opened them and end when it reloads,
  navigates or closes — an open still starting when that happens starts nothing.
- `agents.detect()` looks for `claude`, `codex` and `gemini` on that PATH.

## Entitlements

Hardened runtime is on. `electron-builder.config.cjs` uses
`resources/entitlements.mac.plist` and `resources/entitlements.mac.inherit.plist`
when they exist (else electron-builder's defaults, which have the same keys).
Contents — the app:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.cs.allow-jit</key><true/>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
  <key>com.apple.security.cs.disable-library-validation</key><true/>
  <key>com.apple.security.network.client</key><true/>
</dict>
</plist>
```

…and the inherited one (helpers, shells and agents started in terminals) is the
same without `network.client`, plus `com.apple.security.inherit`.

## Web app hooks

The window's user agent ends in ` OctonoteDesktop/<version>`. The root layout
then adds `octonote-desktop` to `<html>` (and `octonote-desktop-mac` on macOS),
and `globals.css` pads the sidebar header (or the page's top bar when the
sidebar is collapsed) so the traffic lights don't cover it, and makes those
bars drag the window. Other layouts can use `var(--desktop-titlebar-inset)`.

The desktop app is not part of the Vercel (`.vercelignore`) or Railway
(`.railwayignore`, `.dockerignore`: all of `apps/`) builds.
