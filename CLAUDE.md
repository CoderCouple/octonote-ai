# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository state

Port in progress (started 2026-10-08) from `~/Desktop/octo-focus-ai`, the prior overloaded MVP. Done: root configs, `packages/shared`, `packages/api-client`, `services/api` (incl. projects (folders) + Google Docs-style sharing/publishing, 58 tests green). Ported: `apps/web`, `apps/mobile` (fresh Expo SDK 57 app, not a copy of the old one). Git initialized 2026-10-08, no commits yet. Delete this section once the port lands.

## Product

**Octonote AI** — a shipping SaaS where notes and canvases are both first-class. Mobile (iOS + Android) is day-1 with a native feel.

### Entities (decided 2026-10-08; renamed 2026-12-20)

**2026-12-20, user decision: renamed project→stack, notebook→project, presentation→deck everywhere incl. DB (migration 0043); ids prj_ (old) / stk_ (new) = stack, ntb_ = project.** In code and text from before December, `project` means a stack and `notebook` a project; "split" (newer UI word) also meant a stack. The view mode `split` (note and canvas side by side) and a deck's `source.split` keep their names.

| Entity | What it is |
|---|---|
| **Note** | A BlockNote document. Can stand alone. |
| **Canvas** | An octodraw board (our in-house canvas). Can stand alone. |
| **Stack** | An eraser.io-style file: **exactly one note + one canvas** ("a note and a canvas side by side"), viewed as notes / canvas / split. The stack owns its pair — they never appear in the top-level Notes/Canvases lists. Table `stacks`, ids `stk_` (older ones `prj_`). |
| **Project** | A folder ("a folder for notes, canvases, stacks and decks") holding any number of standalone notes, standalone canvases, stacks and decks. **An item is in at most one project** (or none). Deleting a project must not silently delete items — decide (move to root vs. block) when building it. Table `projects`, ids `ntb_`. |
| **Deck** | Slides (`decks`, ids `dck_`), written as slide markdown or made from a note, stack or project. Can sit in a project. |
| **Folder** | Organises items **inside one project** (added 2026-12-21, user decision): folders nest up to 10 levels (`MAX_FOLDER_DEPTH`), at most 200 per project. Not a project and **not a sharing/publishing boundary** — items follow their project's access exactly; permission and public walkers ignore folders. Project editors create/rename/move/reorder/delete them; deleting a folder moves its contents up a level, never deletes items. Folders can't move across projects; moving an item to another project clears its folder. Open folder = `?folder=fld_…` (view state only). Table `folders`, ids `fld_`. |

Sidebar order: **Home, Notes, Canvases, Stacks, Projects, Shared.** Notes/Canvases list standalone items only. Home shows "Shared with you" plus *your own* recent edits (`GET /workspaces/:id/recent`, from the audit log).

### App structure (decided 2026-10-12, same on iOS and Android)

- **Mobile bottom bar = 5 tabs: Home · Notes · Canvases · Stacks · Projects.** Never a sixth — Shared lives on Home ("Shared with you" row + View all) and in the account sheet.
- **Every tab header: your avatar top left, `+` (create) top right.** On Home, `+` opens a menu of all four kinds. Home search is an in-page field, not the native header search bar (iOS 26 moves that to the bottom, under the floating tab bar). The avatar opens the account side panel (slides in from the left): name/email, Shared with you, Settings (Appearance, Workspace, About/legal, Delete account), Sign out. Workspace switching stays on web for now.
- Opened items are full screen (bar hidden): editor header = back · title · Share · ⋯ (Move, Analytics, Delete).
- **Notifications in v1 = share email + a "New" dot on Home's "Shared with you".** No bell/Activity screen or push until v2 (comments/follows give them content).
- Platform differences are native details only (iOS swipe back; Android back button + ripple). Tab headers are compact with the title centred on both — no iOS large titles, not different layouts. No Android FAB.

### Sharing + publishing — Google Docs model (in v1)

**This is the most important feature in the product** (user, 2026-10-08). Build it end-to-end early, give `PermissionsService` the deepest test coverage (a bug leaks private notes), and treat the published reader page as a design priority — it's the first thing non-users see.

- **People with access:** Owner, then per-person **Editor** or **Viewer** by email. Non-users get a pending invite (email via Resend) that resolves on signup.
- **General access:** `restricted` (default) or `anyone_with_link` as viewer/editor. The link is the normal resource URL — no separate token table. Anonymous visitors can only view; editing requires sign-in.
- **Publish to web:** separate toggle → public read-only page at a slug URL, server-rendered by Next.js for OG previews. A note, canvas, stack, deck **or whole project** can be published.
- **Published state is inherited at read time**, not copied to children: a resource is publicly readable if it or any ancestor is published. Items added later to a published project become public automatically — the editor must show a "Published via <project>" badge so this is never a surprise.
- **Inheritance like Google Drive:** project → stack → note/canvas. Highest grant wins.
- Applies to notes, canvases, stacks, projects, decks.
- **Published notes (built 2026-10-13):** byline (author display name + avatar, publish date, read time — never emails/ids), **upvote/downvote** (user decision 2026-10-13: in v1; `resource_votes`, one vote per signed-in reader, counts on both arrows, signed-out taps go to /login?next=), heading minimap pinned to the right window edge *as the scrollbar* (native scrollbar hidden on desktop), project minimap on the left edge only when read inside a published project, phone floating bar (votes · contents · share) that hides on scroll down. The minimap reads headings from the blocks BlockNote loaded (stored docs may lack block ids).
- **Published canvases / stacks / projects (built 2026-10-13):** on desktop the canvas and stack title bar (title, byline, votes, copy link, stack's Note/Split/Canvas switcher) renders *inside the site header* via `HeaderSlot` (a portal into `#pub-header-slot`). Canvas: figures minimap on the right + zoom controls; phones get a votes · Figures · fit · share bar. Stack: opens on the author's `defaultView`; split = note pane (own heading minimap) + canvas pane (`CanvasStage`); phones get a Note | Canvas toggle; figures embedded in the note offer "See on canvas". The project rail shows on stacks too, on the left edge in every view (user decision 2026-11-03, reversing 2026-10-13). Project: header + kind filters + items as grid cards or list rows (reader's choice, remembered; grid on desktop / list on phones by default); the public API returns thumbnail, excerpt and reading time per item.
- **Not in v1:** Commenter role, note comments, highlights, follows, password/expiring/max-use links. (Canvas comments are v1 — see below.)

## v1 MVP scope — hard limit

**v1 = notes editor + canvas + the organisation and sharing around them.** The list below is frozen; anything new goes to v2.

**IN SCOPE:**
- Notes editor (BlockNote) — standard blocks (paragraph, heading, list, todo, code, quote, divider, image) + custom blocks: `canvas-reference`, **`mathBlock` + inline `math` (KaTeX) and `mermaid` diagrams** (added 2026-10-09, user decision; Mermaid ported from OctoFocus with `securityLevel: "strict"`). Pasted markdown with `$…$`, `$$…$$`, ```math or ```mermaid is converted by `features/notes/lib/markdown-import.ts`.
- `canvas-reference` block — references a canvas page in the workspace. Renders a thumbnail (PNG snapshot stored on the canvas record) + canvas title. Clicking opens the canvas page. **Reference only, not inline rendering.** No tldraw instance inside the note.
- Canvas (**octodraw**, `packages/octodraw` — replaced tldraw 2026-10-28, see below) — its own toolset, **including comments, Export (PNG/SVG/PDF/copy), Present and Slides (all v1, user decision 2026-10-29)**, an **element toolbar inside opened figures + a figure code pane + a richer item selection bar and right-click menu** (2026-10-30, user decision; see `packages/octodraw/CLAUDE.md` › Element toolbar), plus **Rearrange** (added 2026-10-20, user decision): a header menu that lays out the selection (or the whole canvas) vertically or horizontally with dagre, keeping surrounding boxes around their contents; one undo step (`features/canvas/lib/rearrange.ts`, works on octodraw items).
- Standalone notes, standalone canvases, stacks (1 note + 1 canvas), projects (folders)
- Sharing + publishing (Google Docs model above)
- **View analytics for published pages** (added 2026-10-09, user decision): anonymous hourly views + daily unique visitors (`resource_views`; uniques via Plausible-style daily-rotating salt hash of account id or IP+UA, salt and hashes deleted daily), bots/link previews and the item's own owners/editors skipped, nothing about the visitor stored; owners + editors see a chart in the list's Analytics panel. No visitor tracking on published pages (PostHog never loads there — see Tracking below).
- **Studio** (added 2026-11-13, user decision; sidebar item after Stacks/Projects): turn a source — pasted text, a web page (SSRF-safe fetch, `services/api/src/service/lib/studio-sources.ts`), a note/canvas/stack, or a PDF (text via `unpdf`, ≤7 MB, base64 in JSON) — into ONE block: infographic, mindmap, flashcards, quiz, mcq (Practice), matching or a text summary. `studio_items` table (0039, RLS), `StudioService` + `/studio` routes; the source is read in the request, the AI runs in the background (`ComposeAiService.generate`: that kind's schema only, validated, one repair round), max 3 running per person, stale runs fail after 10 min. Private until published (`published_at`) → `/s/<id>`, which never shows the source text. "Add to note" appends the block as a fence or makes a new note. Everything renders with our own libraries (no third-party renderers). Tests: `services/api/test/integration/studio.test.ts`.
- **Tracking (hybrid, 2026-10-14, user decision).** Our own DB is the source of truth for the admin dashboard: `activity_days` (one row per user/day/source web|mobile|cli, written by the auth guards; apps send `x-octonote-client`), `billing_events` (subscription history diffed in `BillingService.syncSubscription`, plus `invoice.payment_failed`), and `GET /admin/metrics`. **PostHog (US)** for product analytics: memory-only (no cookies), via `/ingest` on our domain, no autocapture; masked replays in the signed-in app only (editor/canvas carry `ph-no-capture`); anonymous page views + sign-up clicks on marketing/auth pages; **never** on `/pub`, `/embed` or the admin portal. The API sends key events through `ProductAnalytics` (hooked into `ChangeEventsService.record`, sign-up, billing, codes, CLI tokens). Users opt out with Settings → Privacy → "Help improve Octonote" (`user_preferences.analytics`), which stops both. Off without `NEXT_PUBLIC_POSTHOG_KEY` / `POSTHOG_KEY`.
- **Admin portal at admin.octonote.ai** (2026-10-14): same Next app (`app/admin`, middleware keeps the admin host to `/admin*`), staff only (`users.is_admin`, never CLI tokens). Own session via `POST /admin/handoff` (one-time magic-link token → `/admin-enter`), so it never shares the main site's refresh token. Overview dashboard (incl. website traffic read from PostHog server-side with a query-only key, `GET /admin/traffic`) and **Explore** (`/admin/explore`, `POST /admin/explore`: slice/dice/drill-down/roll-up over PostHog traffic, sign-ups, activity, items and published-page reads; datasets in `EXPLORE_DATASETS`), both with an "Exclude staff" switch — **staff = admins, anyone @octonote.ai, and the API's `STAFF_EMAILS`** (`common/staff.ts`; staff are never sent to PostHog either), people/workspace lookup, give/extend Pro (`pro_grants`, plan source `grant`), cancel-now + refund, promo codes, student email endings, and `admin_audit` for every change.
- **Support access — staff call it "Piggyback" ("view as user", added 2026-10-30, user decision; staff-facing UI says Piggyback, user-facing Settings + privacy notice say Support access):** staff open a person's account **read-only** to reproduce bugs. The person grants it in Settings → Privacy (24 h / 7 days, `support_access_grants`); an admin may **override** without a grant only with a written reason (audited in `admin_audit`). **No email is sent, and the person's Settings don't flag overrides differently** — every visit is just listed (user decision 2026-10-30). `via` still records grant vs override in the DB for the internal record. Admin → a person → Support access starts a 30-minute session (`support_sessions`, `ons_…` token stored hashed) and opens `/support-enter#t=…` on the main site, which keeps the token in the `octonote_support` cookie (main host only; admin pages never use it). Both auth guards accept `ons_` tokens as the person, **refuse every non-GET except `DELETE /support-session` (Exit)**, log each request (`support_session_requests`), skip activity; `AdminGuard`/`requireWebSession` refuse them; `SupportViewInterceptor` reports every `myRole` as `viewer` so editors open read-only; no PostHog. Withdrawing the grant ends sessions at once. Starts/ends/overrides go to `admin_audit`; the person sees every visit in Settings. Tests: `test/integration/support-access.test.ts`.
- **Billing — Free + Pro** (added 2026-10-12, user decision). Billing belongs to the **workspace** (individuals/creators upgrade their personal one; a per-member **Team** plan, a **Creator** plan and a separate **AI** plan come later — `workspace_billing.plan` is free text so they slot in). **Free:** 10 notes, 10 canvases, 10 stacks, 10 projects per workspace (a stack's own note/canvas don't count; deleted/archived free a slot) and **one owned workspace**. **Pro:** $20/mo or $200/yr, unlimited (raised from $10/$100 on 2026-11-03, user decision; existing subscribers keep what they pay, because Stripe keeps a subscription on its price: `workspace_billing.price_cents` records it for MRR, and switching monthly/yearly moves them to the current price). Constants in `packages/shared/src/billing.ts`. Enforced server-side in every create (`PlanLimitsService.assertCanCreate` → HTTP 402 `PLAN_LIMIT`) — **only when `STRIPE_SECRET_KEY` is set**. Clients turn 402 into the upgrade prompt; once *any* kind is at its limit the prompt also appears proactively, at most once a day per workspace. Payment = Stripe Checkout + Billing Portal on the **web only**; webhook `POST /billing/webhook` mirrors subscriptions into `workspace_billing`. Mobile never sells: "See plans" opens the web page (re-check App Store/Play rules on linking out before store submission).
- **Creators / influencers (partners)** (added 2026-10-21, user decision): Admin → Creators (`/admin/partners`) adds a partner and generates a unique code from their name (PRIYA, PRIYA2…; never one a promo code uses). The code is their link (`octonote.ai/?ref=priya` — the middleware remembers `?ref=` on any page; a creator's ref is never replaced by a later click) and optionally their audience's promo code (same name, audience `creator`). People become theirs via the link at sign-up or the code (`partner_referrals`, first partner wins). The Stripe webhook's `invoice.paid` records each payment from a referred person's workspace in `partner_commissions` with the partner's share (`commission_percent` for `commission_months` after that person's first payment; 0 outside the window or when switched off). Payouts are marked by hand. Needs `invoice.paid` enabled on the Stripe webhook endpoint.
- **Follow-ups CRM** (added 2026-10-21, user decision; built in layers — design canvas https://claude.ai/artifact/QidF79ovZrnmPenoNnVuBx): Admin → Inbox (`/admin/inbox`). Layer 1 (built): everyone who signed up (never staff) with folders Needs attention / Not contacted / Everyone, status (`crm_contacts`, audited), a timeline mixing what we know (signed up + source, first note/canvas/stack/project, codes, staff Pro, billing events — read from their tables, never titles or content) with conversations staff log (`crm_entries`: LinkedIn, call, WhatsApp, meeting, note; the first one moves New → Contacted), and follow-ups (`crm_followups`, assignable to staff only). Layer 2 (built): email from the Inbox via Resend (`common/crm-mailer.ts`, `CRM_MAILER`) as "<first name> from Octonote" <hello@octonote.ai>, hidden copy to `CRM_BCC` (default hello@), templates in `@octonote/shared` `CRM_TEMPLATES`, Sent folder. Layer 3 (built): each email gets its own reply address `r-<entry uuid>@$CRM_REPLY_DOMAIN` (reply.octonote.ai: MX → Resend receiving, set 2026-10-21); `POST /crm/inbound` verifies Resend's `email.received` webhook (`RESEND_WEBHOOK_SECRET`, svix headers over the raw body), fetches the text (with `RESEND_RECEIVING_API_KEY`, a full-access key; `RESEND_API_KEY` stays sending-only), trims quoted history, saves it as `email_in` (dedup by Resend id, falls back to the sender's email), New/Contacted → Replied, forwards a copy to the team inbox; unread via `crm_contacts.last_seen_at`. Without those env vars replies just go to hello@. Layer 4 (built): owners (`crm_contacts.owner_user_id`, staff only, audited; Inbox filter) and Admin → Follow-ups (`/admin/followups`, `GET /admin/crm/overview?owner=Next layers: 4 dashboard with charts + owners, 5 sidebar-09 rail across admin.weeks=`): totals, pipeline bars, outreach/replies area chart (plain SVG in the shadcn look, `features/admin/components/crm-charts.tsx`, no chart library), and the day's lists. Layer 5 (built): the admin nav is a sidebar-09 icon rail on desktop (named tabs on phones), a Follow-up panel on People → a person (`crm-panel.tsx`), a 30-day activity strip (`activity_days` per source) and snooze on follow-ups.
- **Students get Pro free for 12 months**: first sign-in with an email whose domain ends in a row of the **`student_email_suffixes`** table (seeded with `edu`; add rows like `ac.uk` in Supabase Studio — no deploy; `enabled = false` retires one; `id` defaults to `sfx_<uuid>` in SQL) sets `users.student_pro_until`; never extended; covers workspaces they own.
- **`octonote` CLI for agents** (added 2026-10-13, user decision — "the last interface and a very important one"): `packages/cli` (`@octonote/cli`, bin `octonote`) lets Claude Code / Codex / scripts create, read and edit notes (markdown), draw canvases from mermaid flowcharts, manage stacks/projects/decks (`octonote stack|project|deck`; `split`, `notebook`, `presentation` stay as hidden aliases, like `--notebook` for `--project`), publish and share. Talks only to the public API (own small HTTP client, no private workspace deps, so it can ship to npm). JSON when piped, stable error codes + exit codes, never prompts. Auth: `octonote login` → `/cli/connect` (Authorize) → token handed to a 127.0.0.1 listener (paste fallback); or `OCTONOTE_TOKEN` from Settings → CLI & agents. Tokens (`cli_tokens`, `ont_…`, SHA-256 at rest) work in both auth guards and can't mint tokens or delete the account (`requireWebSession`). Tokens don't pile up: a new login clears that computer's never-used tokens (`CLI · <hostname>`; used ones stay, since another computer can share the hostname), the CLI revokes the stored token it replaces, and Settings has "Revoke unused". Agents learn it via `octonote guide` / `octonote setup claude|codex` (+ `--skill`); the guide text lives in `packages/cli/src/guide/agent-guide.ts`.
- **Content formats live in `packages/content`** (`@octonote/content`): markdown ⇄ note blocks (the editor's paste importer, the API's `/pages/:id/markdown` routes and the CLI all use it), mermaid flowchart/class diagram → octodraw canvas (`mermaidToOctodraw`, dagre layout); `toOctodrawDocument` returns a stored document or an empty one. The 92 tldraw canvases were converted on 2026-10-28 and the converter, the `document_tldraw` backup column and the convert scripts were then deleted (migration 0023); the API rejects non-octodraw documents. octodraw's document types are copied in `src/canvas/octodraw-types.ts` (content builds to CJS and can't import octodraw's TS source) — keep them in step with `packages/octodraw/src/canvas/model.ts`; the tests check against octodraw's real `isCanvasDocument`. Server-only parts are in `@octonote/content/server`, which loads BlockNote's ES build with a native import (its CJS build is broken in Node).
- **Grid / list views** (added 2026-10-13, user decision): every library list (web Notes/Canvases/Stacks/Projects/project view, mobile tabs + project page) and the published project toggle between table/list and a grid of cards, remembered per list per device. Cards show the canvas thumbnail (a stack's canvas), a note's opening lines, or a project's item counts. Thumbnails: a note shows its first image, a canvas the whole canvas, a stack its first figure (else the whole canvas, else its note's first image). Drawn 1600px wide (`features/canvas/lib/thumbnail.ts`). Canvases with a missing or older picture (`thumbnailIsStale`) get a new one from `ThumbnailBackfill` when a web list shows them; the old one shows until then.
- **Figures have their own links** (added 2026-11-04, user decision): `/f/<fig id>` (page) and `/f/<fig id>.png` (picture; a rewrite to `app/api/figure-image`, which passes the viewer's session to `GET /figures/:id/image`). You can see a figure if you can read its canvas or a note showing it, by sharing or because either is published (directly or through its stack/project), or if the figure was **published by itself** (`canvas_figures.published_at`, owner only, its canvas stays private). The record is made when a canvas is saved, from any client (`syncCanvasRows`); the picture still needs a browser, so an editor opening the figure's page or a note showing it draws a missing one (`getFigureWithPicture`). Everyone else gets 404, and seeing a figure never reveals its canvas. `figure_embeds` records which notes show which figures: `FiguresService.syncNoteEmbeds` runs on every note save and only counts a figure the saver can see (checked later if the figure doesn't exist yet, `verified`), or anyone could expose a private figure by writing its id into their own published note. Saves also move old Storage links to `/f/` (`service/lib/figure-urls.ts`). The `canvas-figures` bucket is private; the picture isn't cached (`private, no-cache` + ETag), so unpublishing is immediate. Assistant cards have no session, so they get one-hour signed links (`signedImagesForCanvas`, `withSignedImages`). Share button on a selected figure (`figureShare` prop → `FigureShareMenu`). Tests: `test/integration/figures.test.ts`. Note images and canvas thumbnails are still in public buckets.
- **Report a bug / Request a feature** (added 2026-11-02, user decision; design canvas https://claude.ai/artifact/ThphSm3wvA1ARUi9jax3w2): one form on web (`features/feedback`, opened from a row on Home, the account menu, Settings, or `?feedback=bug|feature`; the marketing footer goes through sign-in) and mobile (`app/feedback.tsx`, from Home, the account panel, Settings), replacing the old mail draft. Signed-in only, 10 an hour per person. `POST /feedback` stores it in `feedback_items` with the person's id and email, workspace, plan, device, app version, page, time zone and rough location (Vercel's geo headers via the web app's `/api/geo`; the IP is never stored); the form lists what's attached. Screenshots (PNG/JPG/WebP, 5 MB, checked by their bytes) go in the **private** `feedback-screenshots` bucket and staff see them through links that expire. **Admin → Feedback** (`/admin/feedback`, new-report badge, a card on Overview): status New/Planned/Done/Won't do and team notes, both audited; hello@ gets a copy. No public roadmap, voting or status emails. Reports and screenshots go when the account is deleted. Tests: `test/integration/feedback.test.ts`.
- **Title search** (added 2026-10-12, user decision): a search field on Home (web + mobile) that finds notes, canvases, stacks and projects by name. Full-text search stays v2.
- Auth (Supabase: email code + **Google, Apple, Microsoft** sign-in — Apple/Microsoft added 2026-10-13, user decision; Apple is also required by App Store guideline 4.8 once any social login exists on iOS). Buttons only render for providers enabled in Supabase (GoTrue `/auth/v1/settings`), so a half-configured provider never shows a failing button.
- Create / rename / delete / list for every entity
- Auto-save on debounce
- Mobile parity for both surfaces (reference block included)

## v2 (started 2026-10-27)

- **Assistant apps — in progress (user decision 2026-10-27):** one remote MCP server in `services/api` (Streamable HTTP) with OAuth sign-in, exposing the CLI's commands as tools → a Claude.ai custom connector, a ChatGPT app (Apps SDK; in-chat preview card later) and Gemini CLI. Auth follows the MCP 2026-07-28 spec: Octonote is its own authorization server (PKCE, CIMD with DCR kept for older clients, RFC 9728 resource metadata, RFC 8707 audience binding). Publish/share/delete only on request, as in the CLI. Connecting an app again replaces its older connection (same name and same sign-in website, `OAuthService.replaceOlderConnections`); apps that sign in through localhost never replace each other, so two computers don't disconnect each other. Everything else in the deferred list below stays deferred until the user picks it.
- **Comment-to-edit in the assistant card (built 2026-10-30, user decision):** in the inline card (`services/api/src/mcp/preview-view.ts`) an editor selects text (or clicks an image/table/diagram/code block), writes what should change, and sends it. The card saves it with the app-only tool `note_comment_create` (`_meta.ui.visibility: ["app"]` + `openai/visibility: private` + `openai/widgetAccessible`), posts `ui/message` into the chat (falls back to ChatGPT's `sendFollowUpMessage`), and polls `note_comment_status` every 2 s: spinner while pending/working, green tick when done, red ✗ + reason + Retry when declined/failed, the note redrawn in place after each change. The model uses `note_comment_get` → `note_comment_apply` (replaces **only** the selected top-level blocks; refused with 409 if they changed since it read them) or `note_comment_decline`. Anchors are block ids from `noteDocumentToAnchoredHtml` (`<div data-b="…">`; `i:<n>` for old blocks without ids, checked against the quote, ids assigned on first comment). Other open comments on replaced blocks move to the replacement and must be re-read. Table `note_comments` (`cmt_`), max 20 open per note, editors only. **These are edit requests for the assistant, not the deferred people-to-people note comments** — the editor doesn't show them. Notes and stack notes only (not canvases). Commenting appears only when the host reports `hostCapabilities.serverTools` (or exposes `window.openai.callTool`). Tests: `test/integration/note-comments.test.ts` + the MCP end-to-end loop in `mcp.test.ts`.

**EXPLICITLY DEFERRED to v2+ (do not add in v1 even if "it's small"):**
- **Inline canvas block** (a full canvas rendered inside a note) — ships in v2 after we learn how users actually use the `canvas-reference` block. Do not add the canvas inside the BlockNote editor in v1.
- Custom diagrams-as-code DSL beyond Mermaid
- AI diagram generation (Claude)
- Multiplayer (Yjs / Hocuspocus) — single-user with auto-save is enough
- Note comments, highlights, follows, Commenter role (votes moved into v1 on 2026-10-13; canvas comments moved into v1 on 2026-10-29)
- Export of notes (PDF / PNG) — canvas export is v1 (octodraw's Export menu)
- Custom eraser-style DSL
- Mind maps, flashcards, charts, live code, infographics — all the overload-triggers from the prior MVP
- Desktop app (the CLI moved into v1 on 2026-10-13)
- Voice / transcription / meetings
- AI agents

The prior version (`~/Desktop/octo-focus-ai`) failed because the MVP had three products' worth of features. The v1 list above has already grown once (projects (then called notebooks), standalone items, sharing); it is now frozen. Resist "while we're at it."

## Standalone component libraries (added 2026-11-11, user decision)

Three independent React libraries, each with its own schema, validation, renderer, theme tokens and tests, and **no dependency on each other or on the app**: `packages/interactive` (`@octonote/interactive`: flashcards, practice MCQs, quiz, mind map, matching, sessions; CSS prefix `ix-`), `packages/widgets` (`@octonote/widgets`: basic controls + JSON content blocks + explorable widgets + in-house infographics (cards/process/stats/compare/timeline/bars); `wg-`), `packages/motion` (`@octonote/motion`: animation primitives + schema-2.0 JSON explainer scenes — 16×9 unit canvas, relational layout, axes/plots/TeX, draw/write/morph/trace/camera, timeline compiled so a frame is a pure function of t, player with scrubber + WebM download; `mo-`). `packages/compose` (`@octonote/compose`) is the agent on top: it plans whether to answer in text or compose blocks from the three libraries (catalog with use/avoid guidance per block, generated from their zod schemas), streams blocks as they complete, validates each and repairs only invalid ones, edits earlier answers on follow-ups, takes what the learner did as context, and (only with `allowCustom`) writes custom HTML run in a `sandbox="allow-scripts"` iframe with a no-network CSP and a nonce-checked postMessage bridge. Choice evals: `pnpm --filter @octonote/compose eval` (needs `ANTHROPIC_API_KEY`). Demo: `apps/components-playground` (Vite, :5190; its "Generate with Claude" tab needs `ANTHROPIC_API_KEY` in that app's `.env.local`). Specs from models are untrusted data: validated with zod, never executed, size-limited. Names never say "learning" (user decision). **In notes since 2026-11-11 (user decision, reverses the v2 deferral of mind maps/flashcards for notes):** one BlockNote block `interactive` (props `kind`, `spec` = JSON string; `apps/web/src/features/notes/blocks/interactive-block.tsx`) renders every catalog kind (widget, flashcards, mcq, quiz, mindmap, matching, scene, custom) in the editor, stack notes, /pub pages and mobile (WebView). Markdown form is a fence named after the kind holding the JSON (`packages/content`), so the CLI and assistant connectors write them (MCP tool `interactive_block_format` gives agents the schema). Specs are validated where they render; on save `pages.update` validates them through `ComposeAiService` — markdown writes (CLI/assistants) are **refused** with the reason (422), editor autosaves **demote** invalid blocks to code blocks so saving never gets stuck. Insert via the slash menu (starter + Edit JSON), assistants/CLI, or in-editor AI (`/build with ai` → `POST /ai/compose` returns markdown; "Ask AI" on a block → `POST /ai/blocks/edit`), which needs `ANTHROPIC_API_KEY` (+ optional `COMPOSE_MODEL`) on the API; 30 AI calls/user/hour, in memory per instance. Custom sandboxed apps are allowed in notes (user decision), click-to-run. Learner progress stays in the reader's browser (localStorage). **Explainer videos (Manim, added 2026-11-11, user decisions: captions now / voice later, landscape + portrait 60–120 s, Pro only, local Docker until hosting is chosen):** `packages/manim` (`@octonote/manim`: storyboard → all scene code in one call → render per scene, repair from the traceback ×2, else a title-card fallback → join; `ManimVideo` player with chapters) + `services/manim-worker` (Python/FastAPI in Docker, no secrets, see its README) + `VideosService` (`videos` table, migration 0033, RLS on; MP4/poster in the public `note-videos` bucket under unguessable paths; one job at a time in process; unfinished jobs fail on restart; 10/day/person; needs `MANIM_WORKER_URL`, `MANIM_WORKER_TOKEN`, `ANTHROPIC_API_KEY`). Note block `manimVideo` (prop `videoId`, markdown ```video {"videoId":"vid_…"}```), `/explainer video` in the slash menu. Lessons from octoflash: never pass secrets to generated code, feed tracebacks back instead of regenerating, render per scene.

## Architecture (planned)

Monorepo managed with pnpm workspaces + Turborepo.

```
apps/
  web          Next.js 15 + React 19 + App Router + TanStack Query
               Hosts notes editor (BlockNote) + canvas (octodraw).
               Also hosts marketing landing page.
               Deployed to Vercel.
  octodraw-playground  Vite playground for octodraw (dev only)
  mobile       Expo + expo-router + NativeWind + Supabase + EAS
               Editor and canvas rendered via Expo DOM (React web
               components inside native screens — not WebView).
services/
  api          NestJS 10 + Fastify + Drizzle + Postgres (Supabase).
               Layered: controller → service → repository → db/schemas.
               v1 endpoints: auth, workspaces, pages (note + canvas), CRUD.
               No AI, no multiplayer WS server, no exports, no transcription in v1.
               Deployed to Railway.
packages/
  shared       Zod schemas + ID helpers (ported from octo-focus-ai as-is)
  api-client   Typed client for services/api — imported by web and mobile
  content      Markdown ⇄ note blocks, mermaid → canvas (web, API, CLI share it)
  cli          `octonote` CLI for people and agents (public API only)
  octodraw     In-house canvas (replaced tldraw 2026-10-28); octodraw-server = its AI route (unused)
supabase/      SQL migrations + minimal RLS. Supabase = identity + storage
               + Postgres. Business logic lives in services/api, never in RLS.
```

### Why a dedicated backend (`services/api`), not Supabase-only

Even for v1 (no multiplayer, no AI), a dedicated backend is worth it because business logic buried in RLS policies and Edge Functions becomes unreadable fast. Supabase stays as identity + storage + Postgres; `services/api` owns workspace/page CRUD, authorization, auditing. The frontend talks to `services/api` for everything except auth session management and direct file uploads to Supabase Storage.

### Why NestJS (not Hono, not Express)

Carrying forward from `octo-focus-ai` where the layered pattern is already battle-tested: controller → service → repository → db/schemas, with cross-cutting primitives (BaseResponse envelope, error codes, audit log, permissions, slug allocator, Zod validation pipe, pagination). 79 unit tests already exist. Rewriting this on Hono adds weeks of work with no v1 benefit.

### Reference codebase to port from

`/Users/suniltiwari/Desktop/octo-focus-ai` holds the prior overloaded MVP. Approach: **fresh `octonote-ai` repo, port stable pieces, strip overload.**

**Port forward (keep):**
- `packages/shared` — Zod schemas + ID helpers (direct copy, rename `@octofocus/*` → `@octonote/*`)
- `packages/api-client` — typed client for the API
- `services/api` — the full NestJS layered backend including 79 unit tests, auth, workspaces, pages, permissions, audit log, slug allocator, pagination, BaseResponse envelope, error framework
- `apps/mobile` — Expo + expo-router + BlockNote-in-Expo-DOM + Supabase + NativeWind + EAS build config
- `apps/web` — Next.js 15 + React 19 + BlockNote + tldraw + Tailwind + shadcn + Supabase auth + the marketing landing page shell

**Strip during port (do NOT bring forward):**
- All AI/agent code: `packages/ai`, AI endpoints in services/api, AI-related BlockNote blocks
- All meeting/voice code: Deepgram session tokens, ElevenLabs, meetings module in services/api, mobile recording screens
- `packages/diagrams` — the eraser DSL parser (v2 feature; stays in octo-focus-ai as reference)
- `packages/cli` — not v1
- `apps/desktop` — not v1
- Visualization libraries beyond tldraw: `mermaid`, `mind-elixir`, `@antv/infographic`, `recharts`, `react-live`, `react-quizlet-flashcard` — delete deps
- Custom BlockNote blocks beyond the standard set (keep: paragraph, heading, list, todo, code, quote, divider, image. Delete: anything AI/mermaid/mind-map/flashcard/chart-related)
- Marketing landing's 6 animated use-case sections — keep hero + waitlist, defer the rest

Expected port effort: ~3–4 days of focused deletion + rename + wiring.

### Mobile strategy — native shell + WebView editors (Notion model)

Decided 2026-10-08, following the prior app's final commit (which replaced its Expo DOM spike): navigation, lists, sign-in, projects and headers are native (Expo Router native tabs + native stacks); the note/canvas/stack editors are the web app's focus routes in a `react-native-webview`. One editor codebase.

- **Auth handoff:** the app opens `${WEB_URL}/embed/enter?to=<path>#at=…&rt=…`; tokens ride the URL fragment (never sent to servers). `/embed/enter` calls `supabase.auth.setSession`, strips the fragment, and replaces itself with `to` (validated by `safeNext` — keep that check).
- **In-app detection:** the WebView appends `OctonoteApp` to its user agent; web components hide duplicate chrome (e.g. `BackLink`) when they see it. Don't rely on `window.ReactNativeWebView` — Android only injects it when `onMessage` is set.
- **Mobile sign-in is Google / Apple / Microsoft or email + 6-digit code.** Social sign-in runs Supabase's hosted OAuth in an in-app browser session (`lib/oauth.ts`, implicit flow, tokens from the redirect fragment → `setSession`); redirect is `octonote://auth/callback` in builds and `exp://…/--/auth/callback` in Expo Go (both allow-listed). Native Apple sign-in (`expo-apple-authentication`) waits for a dev/store build. Email uses the code (`verifyOtp`), not magic links: deep links back from mail apps are fragile, and Expo Go has no WebCrypto for PKCE. The same Supabase email carries both the web link and the code.
- Expo SDK 57, runs in **Expo Go** (no custom native modules yet). No NativeWind — plain StyleSheet + `usePalette()` light/dark.

## Locked technology decisions

| Area | Choice | Why |
|---|---|---|
| Web framework | **Next.js 15 (App Router) + React 19 + TypeScript** | Already working in octo-focus-ai (zero migration cost). SSR benefits for marketing landing + future share pages. Mobile is a separate app, so framework choice doesn't affect it. |
| Data fetching | TanStack Query | Standard client-side cache / retries / optimistic updates. Server components for public routes, Query for client. |
| Styling | Tailwind CSS 4 + shadcn/ui + Radix | Already in use in octo-focus-ai. Monochrome design language. |
| Mobile | Expo SDK 57 + Expo Router (native tabs/stacks) + WebView editors | Native shell, one editor codebase; runs in Expo Go |
| Backend service | **NestJS 10 + Fastify + Drizzle** (in `services/api`) | Carried forward from octo-focus-ai where the layered pattern is already proven. Deployed to Railway. |
| Database + auth + storage | Supabase | Postgres + auth (identity) + storage. Frontend goes through `services/api`, not Supabase SDK, for business data. |
| Multiplayer server | ~~Hocuspocus~~ | **Deferred to v2.** No persistent WS server in v1. |
| Doc editor | **BlockNote** (built on Tiptap) | Notion-style block-first API out of the box; prior version shipped this successfully. Don't use raw Tiptap. |
| Freeform canvas | **octodraw** (in-house, `packages/octodraw`) | Replaced tldraw on 2026-10-28 (user decision): no paid licence, Eraser-style diagram-as-code figures, kept **monolithic** in this repo (never a separate npm package). |
| Diagrams-as-code | Mermaid (rendered block) | **In v1 since 2026-10-09** as a note block; lazy-loaded, strict security. The eraser-style DSL is still v2. |
| Multiplayer | ~~Yjs~~ | **Deferred to v2.** v1 is single-user with debounced auto-save. |
| AI | ~~Anthropic Claude~~ | **Deferred to v2.** No AI in v1. |

### octodraw (replaced tldraw on 2026-10-28)

`packages/octodraw` (`@octonote/octodraw`) is our own canvas, merged from the CoderCouple/octodraw repo; its own `packages/octodraw/CLAUDE.md` describes the internals. `packages/octodraw-server` (AI route) and `apps/octodraw-playground` came with it; **the AI assistant is not wired up yet** (user decision — octodraw only shows AI buttons when the host passes `onAskAi`). It uses **Eraser's icon artwork by default (`iconSet` 'eraser', user decision)**; that artwork has no redistribution licence — never publish octodraw as a public package. The web app's canvas lives in `apps/web/src/features/canvas` (editor `octo-canvas.tsx`, theme from design tokens `lib/octodraw-theme.ts`, thumbnails/figure PNGs rendered from the document in `lib/render.ts`). Figures embeddable in notes are octodraw `figure` items (API id `fig_…` derived from canvas id + item id); old tldraw figures keep their last PNG. Items may carry `link` (http(s) only, `safeLink`). There is no tldraw anywhere — don't bring it back.


## Design system — one source of truth

`packages/design-tokens/src` defines every color, font, type size, radius, shadow and easing for web **and** mobile. Never hard-code a hex/rgba in a component or in `globals.css`.

- **Light = Notion:** pure white surfaces (page, sidebar, cards, popovers all `#FFFFFF`); structure from thin warm-gray borders; gray tints only for hover/selection/placeholders. Text `#37352F`.
- **Dark = Endel:** near-black `#0A0A0B`, soft white "aura" glow (`--aura-*`, transparent in light) + grain on marketing.
- **Monochrome.** The only hue is red, for destructive actions. Font: Inter (what Notion's UI font is based on).
- Semantic names follow shadcn (`background`, `muted-foreground`, …) plus `foreground-strong`, `foreground-subtle`, `surface-*`, `canvas-*`, `orb-*`, `aura-*`.
- Web: `pnpm --filter @octonote/design-tokens build` regenerates the committed `tokens.css` (CSS vars + Tailwind `@theme`), imported by `apps/web/src/app/globals.css`. Its test fails if `tokens.css` is stale or any text/surface pair drops below WCAG AA.
- Mobile: `apps/mobile/src/lib/theme.ts` reads `themes` from the package directly.
- **Logo = the octopus** (2026-11-02, user decision): octopod's body with our face (capsule eyes, small smile), defined once in `packages/shared/src/octopus.ts` (`OCTOPUS_BODY`, `OCTOPUS_FACES`, `octopusSvg`). Black-filled on light, white-filled on dark; the face is cut out in the surface colour. Moods: `happy` (the logo), `waiting` (in progress, pulsing dots), `error` (X eyes, wiggly mouth), `sleepy` (offline / empty). Web `components/octopus-mark.tsx`, mobile `components/logo-mark.tsx` (react-native-svg), the assistant card and OG images all draw it from there. Every logo file (favicon, brand PNGs used by emails and the API favicon, mobile icons + splash, docs logos, ChatGPT plugin icons, the `/brand` page downloads in `public/brand`) comes from `pnpm brand:assets` (`scripts/brand-assets.mjs`, renders PNGs in Chrome) — rerun it after changing the octopus. octonote.ai/brand is the brand assets page.
- Marketing feature demos (`apps/web/src/app/(marketing)/_components/demos`) animate the *real* features via `useDemoStep` (pauses off-screen, honors reduced motion).

## Data model principles

- Tables: `projects` (folders; `notebooks` before 0043), `stacks` (`projects` before 0043), `decks`, `pages` (notes), `canvases`, `resource_shares`, plus workspaces/users/preferences/audit.
- `pages` and `canvases` carry `workspace_id` and nullable `stack_id` / `project_id`. **At most one of those two is set** (DB check constraint `*_stack_xor_project`): stack-owned items live via the stack, not a project. Partial unique indexes keep a stack to one live page and one live canvas.
- `stacks.project_id` (and `decks.project_id`, `studio_items.project_id`) is nullable; stacks and decks can sit in a project.
- `folders` (migration 0044, `parent_id` self-reference) and a nullable `folder_id` on pages, canvases, stacks, decks and studio_items. Composite FKs `(folder_id, project_id)` → `folders(id, project_id)` keep an item's folder in its own project, and CHECK `*_folder_needs_project` forbids a folder without a project (so stack-owned notes/canvases never have one). Never list by `folder_id` without `project_id`. Tests: `test/integration/folders.test.ts`.
- Sharing columns (`link_access`, `link_role`, `published`, `public_slug`) live on each shareable table; per-person grants live in `resource_shares`.
- Notes can embed canvases via the `canvas-reference` block (one-way link).
- v1 content storage is JSON (BlockNote document for notes, octodraw `{ version: 1, items }` document for canvases) saved on debounce. No Yjs in v1.

## Commands

```bash
pnpm install
pnpm typecheck                                   # all packages (api includes tests)
pnpm --filter @octonote/shared build             # api imports shared's dist/ — rebuild after changing shared
pnpm --filter @octonote/api dev                  # API on :4000, reads ../../.env
pnpm --filter @octonote/api test                 # all api tests
pnpm --filter @octonote/api exec vitest run test/integration/sharing.test.ts   # one file
pnpm --filter @octonote/api exec vitest run -t "highest grant wins"           # one test
pnpm --filter @octonote/api db:generate          # new migration after editing db/schemas
pnpm --filter @octonote/api db:migrate           # apply to DATABASE_URL
```

### Running locally (full stack)

```bash
supabase start                                   # needs Docker Desktop; local Postgres + auth + storage + Mailpit
pnpm --filter @octonote/api db:migrate           # app tables (Drizzle); storage bucket comes from supabase/migrations
pnpm --filter @octonote/shared --filter @octonote/api-client build
pnpm --filter @octonote/api dev                  # :4000
pnpm --filter @octonote/web dev                  # :3000
```

Root `.env` (API) and `apps/web/.env.local` (Next only reads its own folder) hold the local Supabase values from `supabase status -o env`. Magic-link emails land in Mailpit at http://127.0.0.1:54324; Supabase Studio is http://127.0.0.1:54323.

Phone / emulator testing uses the Mac's LAN IP everywhere (root `.env`, `apps/web/.env.local` incl. `LAN_HOST`, `apps/mobile/.env`, and `auth.external_url` + redirect URLs in `supabase/config.toml` — `external_url` must end in `/auth/v1`). Run the web app with `pnpm --filter @octonote/web dev -H 0.0.0.0` and the mobile app with `pnpm --filter @octonote/mobile start --lan`, then open `exp://<LAN-IP>:8081` in Expo Go. The IP changes with the network (office ↔ home): run `pnpm dev:ip` (`scripts/dev-ip.mjs`) to rewrite all of those, then restart supabase/api/web/expo.

API tests under `test/integration/` run against real Postgres in-process (PGlite) with the actual migration applied — no Docker needed. Add new sharing/permission tests there, not as mocked unit tests.

### Hosted environment (set up 2026-10-09)

| Piece | Where |
|---|---|
| Supabase | project **OctonoteAI**, ref `xdjeshxjvrbgksgmurnh`, East US, CoderCouple's Org (Pro plan). Linked in `supabase/`. Custom domain **https://auth.octonote.ai** (activated 2026-10-15; CNAME + `_acme-challenge.auth` TXT at Namecheap) — auth/OAuth callbacks use it; the supabase.co URL still works and is what the apps are configured with. |
| API | Railway project **octonote-ai**, service `api` → **https://api.octonote.ai** (custom domain; CNAME `api` at Namecheap → Railway). The address lives in **`API_URL` in `.env.hosted`**; after changing it run `pnpm api-url:sync` (Vercel `NEXT_PUBLIC_API_URL` + redeploy, mobile env, prints the Stripe webhook URL). The CLI defaults to api.octonote.ai. **Deploys from GitHub on every push to `main`** that touches the API. The build/deploy settings live **on the Railway service** (Settings), not in `railway.toml` — Railway deprecated config files and never read ours, so until 2026-10-22 deploys ran without migrations or a health check (a crashing build went live). Now set there: the `Dockerfile` (Dockerfile path; the API reports builder RAILPACK but builds from it), watch paths, pre-deploy `db:migrate:deployed` (→ `src/migrate.ts`, runs before the new version takes traffic; a failed migration stops the deploy), health check `/health` (a version that doesn't start never takes traffic), restart on failure ×3. `test/boot.test.ts` builds and starts the whole app, so DI wiring mistakes fail `pnpm test`. To ship something unpushed: `pnpm deploy:api` (retries Railway's flaky upload; `.railwayignore` keeps it small). |
| Web | Vercel project **octonote-ai** (root `apps/web`) → https://octonote-ai.vercel.app (**auto-deploys on every push to `main`** — prefer that; manual `vercel deploy --prod --yes` from the repo root uploads the working tree incl. uncommitted files; `.vercelignore` keeps env files out) |

- Hosted credentials live in the git-ignored root **`.env.hosted`** (DB password, keys, URLs). Never print or commit them.
- DB migrations against hosted run automatically on API deploy (above). By hand: `set -a; . ./.env.hosted; set +a; DATABASE_URL="$DATABASE_URL" pnpm --filter @octonote/api db:migrate`, plus `supabase db push` for `supabase/migrations`.
- Auth settings (site URL, redirect URLs, the sign-in email template with the 6-digit code) are in `supabase/config.toml` under `[remotes.production]`; apply with `supabase config push`.
- **Every `public` table must have RLS on with no policies** (migration `0003_lock_public_tables`, enforced by `test/integration/security.test.ts`): Supabase serves `public` over its Data API with the anon key, and only `services/api` may touch app data.
- Email: production SMTP is Resend (`[remotes.production.auth.email.smtp]` in `supabase/config.toml`, sender hello@octonote.ai, project cap `email_sent = 100`/hour, pushed 2026-10-13). Share-invite emails come from the API itself (`common/email.service.ts`) and need `RESEND_API_KEY` + `RESEND_FROM` on the Railway `api` service (set 2026-10-13). The key comes from `RESEND_API_KEY` in `.env.hosted` at push time: `set -a; . ./.env.hosted; set +a; supabase config push`. octonote.ai DNS is at Namecheap; Resend's DKIM/SPF records live there. Without SMTP, Supabase's built-in sender only delivers to members of the Supabase org.
- CLI releases: `@octonote/cli` is on npm (2026-10-24). Bump `version` in `packages/cli/package.json` + `src/version.ts`, run `pnpm --filter @octonote/cli build` (regenerates the /cli reference), commit, then `git tag cli-v<version> && git push origin cli-v<version>`. `.github/workflows/publish-cli.yml` publishes via npm Trusted Publishing (no token/2FA) and pushes the refreshed octonote.ai backup tarball to main.
- Mobile: `pnpm mobile:env hosted` / `pnpm mobile:env local` switches the app (writes/removes `apps/mobile/.env.local`), then restart Expo with `--clear`.
- Stripe (test mode first): API env `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO_MONTH`, `STRIPE_PRICE_PRO_YEAR` (+ `PUBLIC_APP_URL` for redirects). Locally, `stripe listen --forward-to localhost:4000/billing/webhook` prints the webhook secret.
- Social sign-in: `[remotes.production.auth.external.{google,apple,azure}]` read `GOOGLE_OAUTH_CLIENT_ID/SECRET`, `APPLE_OAUTH_CLIENT_ID/SECRET`, `AZURE_OAUTH_CLIENT_ID/SECRET` from `.env.hosted`. Callback for all three: `https://auth.octonote.ai/auth/v1/callback` (the custom domain; Google also keeps the old supabase.co one). Switch a provider on in `config.toml` only once its keys are in `.env.hosted`, then `supabase config push`. **Google and Apple are live (2026-10-15); Microsoft is next** (Azure app with the same callback, keys in `.env.hosted`, switch on in `config.toml`, push). Google's screen shows "Octonote AI" + logo (brand verified; authorized domain octonote.ai only). Apple: Services ID `ai.octonote.signin` (App ID `ai.octonote.app`), secret from `scripts/apple-client-secret.mjs` — **expires 2027-04-13**. Apple's private email relay has octonote.ai, send.octonote.ai and hello@octonote.ai registered (re-register if the sender changes). Provider logos for both apps live in `packages/shared/src/brand-marks.ts`. **The Apple secret is a JWT that expires after ≤6 months** — regenerate from the .p8 key and re-push before then.
- Before a public launch: provider credentials set + pushed (social sign-in above). (Done: custom domain octonote.ai.)

## API structure notes

- **Every read/write of a note, canvas, stack, project or deck goes through `PermissionsService.require(userId | null, {kind, id}, action)`** — never gate on workspace membership alone, or shared users get 404s. Workspace-membership checks (`WorkspacesService.requireRole`) are only for workspace-level lists/creates.
- Actions: `view` (viewer), `edit` + `share` (editor), `manage` = general access, publish, move, delete (owner).
- `GET /pages/:id`, `/canvases/:id`, `/stacks/:id`, `/projects/:id` (alias `/notebooks/:id`), `/decks/:id` use `OptionalSupabaseAuthGuard` so "anyone with the link" works signed-out; all other routes use `SupabaseAuthGuard`.
- Public reads (`/public/:slug`, `/public/:slug/:kind/:id`) are unauthenticated; `PublicService.getChild` verifies the item is inside the published root — keep that check.
- `CoreModule` (global) provides all repositories and cross-cutting services; `FeaturesModule` holds controllers + feature services. Don't re-register providers per module.
- Fastify body limit is 10MB (autosave sends whole documents).
- **Revisions + live updates (phase 1 of the desktop/IDE plan, 2026-12-30):** pages, canvases and decks have `revision` (migration 0045), +1 on every *content* save (never title/settings/thumbnail). Content saves may send `baseRevision`; a stale one is refused with 409 `STALE_REVISION` (`extra.revision` = current) via the repos' `updateContent` (conditional UPDATE, so races lose cleanly). `GET /live?items=…` (SSE, `live.controller.ts`) streams change events for items the caller can view, re-checking access per event, never content; `ChangeEventsService.record` publishes them through `LiveEventsService` (in-process EventEmitter — needs LISTEN/NOTIFY or Redis before running more than one API instance). Who/where comes from `RequestOriginInterceptor` (AsyncLocalStorage: via web|mobile|cli|mcp, `x-octonote-agent`, `x-octonote-session`). Web: `lib/live/live-hub.ts` (one stream per tab), `useNoteSync` and `octo-canvas.tsx` reload in place with Undo, or show `ConflictBar` (Keep mine / Load their version) when there are unsaved edits. CLI `note pull` writes `revision` into front matter, `note push` sends it (`--force` overrides). Tests: `test/integration/live-updates.test.ts`, `e2e/tests/integrations/live-updates.spec.ts`.
- **Version history (desktop/IDE plan, 2026-12-30):** content saves of notes, canvases and decks call `RevisionSnapshotsService.afterSave` (CoreModule; never fails the save) → `item_revisions` (migration 0046). A save within 5 min of the newest snapshot's `window_started_at` updates it in place (credited to the last saver), per item, not per author: someone else or an agent splits off a new one only while < 2 started in the window (`REVISION_SNAPSHOTS_PER_WINDOW`), so the newest is always the current content. In-place writes are conditional (`kept = false AND revision = read`, `overwriteRevision`/`markKept`), so a racing save never overwrites a snapshot a version uses; `kept` rows (used by a version, or taken before a restore) are never overwritten. Max 200 per item (`ITEM_REVISIONS_MAX`), oldest pruned, never one a `project_version_items` row uses; max 100 versions per project (`PROJECT_VERSIONS_MAX`, oldest dropped), 30 versions/person/hour, 60 restores/person/hour (in memory). `HistoryService` + `history.controller.ts`: `GET/POST /projects/:id/versions` (a version = every live note/canvas/deck in the project, folders and stack pairs included), `GET /pages|canvases|decks/:id/revisions[/:rev]`, `POST /pages|canvases|decks/:id/revisions/:rev/restore { baseRevision }` (409 if newer; keeps the current content first), `POST /versions/:id/restore { itemIds? }` → `{ restored, skipped }` (one item failing — 409 after one retry, invalid old content — is reported in `skipped`, the rest still restore). View to list, edit to save/restore, all through `PermissionsService.require`; an *old* revision's content needs edit or non-link access (`resolve(…, { ignoreLink: true })`), so anyone-with-the-link viewers can't read what was deleted before sharing. Restores write through `PagesService`/`CanvasesService`/`DecksService.update` with `baseRevision` (revision bumps, live events fire) and skip deleted/unchanged/no-longer-editable items. Types in `@octonote/shared` `history.ts`. Not in the MCP tools or CLI yet. Tests: `test/integration/history.test.ts`.
- **Terminal relay (desktop/IDE plan, 2026-12-30):** WebSocket `/terminal/ws` on the API's own HTTP server (`ws` with `noServer`, upgrade listener added by `service/terminal/terminal-relay.service.ts` on bootstrap; wire format in `terminal-protocol.ts`). First frame `{type:"auth", token}`: hosts (`octonote connect`) use a **full** `ont_` CLI token then `hello {hostId,name,platform}`; browsers a Supabase session then `attach {hostId}` (answered `{type:"attached", hostId, name, platform}`); support `ons_` and clipper tokens are refused, and each token may only play its role. Hosts are keyed by userId+hostId, so attaching only ever finds the same person's computers. `open/input/resize/close` go browser→host and `opened/output/exit/error` host→browser, routed by sessionId to the browser that opened it; the relay never stores or logs terminal data. Caps: 64 KB frames (bigger closes, 1009), 8 sessions per host, 20 hosts / 40 browser sockets per person; ping/pong heartbeats; closes at Supabase token expiry (**the web sends a fresh `auth` on the open socket on every `TOKEN_REFRESHED`** — otherwise long terminals die at expiry; another person's token is refused) and when a CLI token is revoked (rechecked every 5 min). A host that drops ends each terminal with `exit` code -1; browsers stay attached to the computer *id* and get `attached` again when it says hello, with no re-attach. One connection per computer id: a hello from the **same** CLI token replaces the older one (closed 4409, final for the CLI, so two `octonote connect` never flap); another token is refused (4412) while the connected one's token is valid — a leaked token can't take over a computer. `attached` and `GET /terminal/hosts` carry `tokenId/tokenName/tokenCreatedAt`. Backpressure: over 1 MB waiting on a socket pauses reading the sockets feeding it until it drains; 8 MB waiting or 256 unhandled frames cuts it off. Browser Origins must be in `WEB_ORIGIN`. Attaching records `terminal.attach` in the change log (computer name + platform, no content). `GET /terminal/hosts` lists the person's connected computers (not for support access). **Single API instance assumed** — several instances need the registry shared via Postgres LISTEN/NOTIFY or Redis. Tests: `test/integration/terminal-relay.test.ts`.
- **IDE view (desktop/IDE plan, 2026-12-30):** `/ide` (opt-in) = `IdeWorkbench` (`features/ide/ide-workbench.tsx`) → `IdeShell` with its three slots filled: `TerminalPanel` (features/terminal; relay or, inside `apps/desktop`, the `window.octonoteDesktop` bridge — `apps/desktop/test/bridge-contract.test.ts` fails typecheck if the web's `desktop-bridge.ts` and the preload's `contract.ts` drift), `HistoryDrawer` (features/history, only while open) and `AgentChangesCard` (features/agent-changes, following open note/canvas tabs + the focused stack's pair). Open state lives in `useIdeStore` (`terminalOpen`/`toggleTerminal`, `historyOpen`/`toggleHistory`); `useTerminalPanel` is a view over it, so the top bar's Terminal button, Ctrl+` and the ⌘K palette's commands drive one panel. The terminal and History get the focused tab's project (directly, or through its stack).
- **Optional providers typed `X | null` need `@Optional() @Inject(X)`**: the emitted type is `Object`, so Nest silently injects nothing (found 2026-12-30; `boot.test.ts` checks ChangeEventsService's).

## Original port plan (steps 1–3 done; web + mobile still to do — note they now need projects (folders), sharing UI and /pub pages, which this list predates)

1. Initialize `octonote-ai` with `pnpm` + Turborepo + base configs (`turbo.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.prettierrc.json`, `.gitignore`) — copy these from `octo-focus-ai` and update names.
2. Port `packages/shared` → rename package to `@octonote/shared`, no logic changes.
3. Port `services/api`:
   - Copy wholesale as `@octonote/api`
   - Delete modules/controllers/services/schemas related to: AI, agents, meetings, voice/transcription, diagrams
   - Keep: auth, workspaces, pages (notes + canvases), permissions, audit, slugs, pagination, BaseResponse, error framework
   - Run existing tests, keep what still passes, delete tests for deleted features
4. Port `packages/api-client` → regenerate against the trimmed API surface.
5. Port `apps/mobile` → rename, delete meeting/recording screens, keep editor + canvas screens + auth + navigation.
6. Port `apps/web`:
   - Copy wholesale as `@octonote/web`
   - Delete overload: mermaid/mind-elixir/flashcard/infographic/recharts/react-live code, custom AI blocks, meeting UI
   - Trim deps in `package.json` accordingly
   - Keep: BlockNote editor, canvas, auth flow, workspace/page UI, marketing hero + waitlist
7. Point everything at new Supabase project + new Vercel + Railway + EAS projects.
8. Build the `canvas-reference` custom BlockNote block (web + mobile):
   - Server: canvas record stores a `thumbnail_url` (PNG snapshot regenerated on canvas save, uploaded to Supabase Storage)
   - Block schema: `{ type: 'canvasReference', props: { canvasId: string } }`
   - Renders: thumbnail + title + click → navigate to canvas page
   - Slash menu entry: "/canvas" opens a picker of workspace canvases
   - **Hard rule:** this block does NOT render the canvas inline. If a future session is tempted, that's the inline-canvas feature which is v2.

## Memory

Durable product-level context lives in `/Users/suniltiwari/.claude/projects/-Users-suniltiwari-Desktop-octonote-ai/memory/` (auto-loaded index at `MEMORY.md`). The product-direction memory there is authoritative if it conflicts with this file; update both together.

<!-- octonote:start -->
## Octonote (notes & canvases)

The user keeps notes, diagrams (canvases), stacks (a note + a canvas side by side), projects (folders) and decks (slides) in Octonote. Use the `octonote` CLI to read and write them — never ask the user to copy-paste.

- Run `octonote guide` once per session before using it; `octonote <command> --help` for details.
- Write notes as markdown files (mermaid, `$math$`, code and tables work); draw diagrams as mermaid flowcharts (`--from-mermaid`), which become real, editable canvases.
- Output is JSON when piped: read `id`, `url` and `publicUrl` from it, and always give the user the link.
- Only publish, share or delete when the user asked to.
<!-- octonote:end -->
