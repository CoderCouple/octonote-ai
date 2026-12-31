/**
 * Which URLs the desktop window may show, which go to the system browser, and
 * how octonote:// deep links map onto the web app. Pure functions (no Electron
 * imports) so the tests cover them directly.
 *
 * The rule that matters: only the IDE (/ide on the Octonote web origin) gets
 * the preload bridge (local terminals) — never published pages, studio or
 * figure pages, marketing, or anything else that shows other people's content.
 * Social sign-in runs in the system browser (Google refuses embedded browsers)
 * and comes back through octonote://auth/callback; only our own Supabase auth
 * server's /auth/v1/ pages may load in the window, and never get the bridge.
 * Anything else opens in the system browser, and only when it is http(s).
 */

export const DEFAULT_WEB_URL = "https://octonote.ai";

/**
 * Our Supabase auth servers (the custom domain and the project host the apps
 * are configured with). Only their /auth/v1/ paths count: Storage on the same
 * host serves arbitrary public files. Other projects (local, staging) come
 * from OCTONOTE_AUTH_HOSTS.
 */
export const DEFAULT_AUTH_HOSTS = [
  "auth.octonote.ai",
  "xdjeshxjvrbgksgmurnh.supabase.co",
];

export const AUTH_PATH_PREFIX = "/auth/v1/";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function parse(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

export function isLoopback(url: URL): boolean {
  return LOOPBACK.has(url.hostname);
}

/**
 * The web app's base URL from OCTONOTE_WEB_URL (default octonote.ai). Must be
 * https, or plain http on this computer for local development; anything else
 * (a typo, file:, javascript:) falls back to the default rather than loading.
 */
export function resolveWebUrl(raw: string | undefined): URL {
  const url = raw?.trim() ? parse(raw.trim()) : null;
  if (!url) return new URL(DEFAULT_WEB_URL);
  const ok =
    (url.protocol === "https:" ||
      (url.protocol === "http:" && isLoopback(url))) &&
    !url.username &&
    !url.password;
  return ok ? new URL(url.origin) : new URL(DEFAULT_WEB_URL);
}

/** The page the window opens: the IDE. */
export function ideUrl(web: URL): string {
  return new URL("/ide", web).toString();
}

/** The user agent the window sends: the web app looks for "OctonoteDesktop" in it. */
export function desktopUserAgent(base: string, version: string): string {
  return `${base} OctonoteDesktop/${version}`;
}

/** True only for a URL on exactly the web app's origin (scheme, host and port). */
export function isAppUrl(raw: string, webOrigin: string): boolean {
  const url = parse(raw);
  return !!url && url.origin === webOrigin;
}

/** /ide and everything under it (not /ideas). */
export function isIdePath(pathname: string): boolean {
  return /^\/ide(\/|$)/.test(pathname);
}

/**
 * Whether a page may use the local-terminal bridge: the IDE on the web
 * origin, nothing else on it. Main checks this on every IPC message (the URL
 * can change with pushState) and the preload only exposes the bridge there.
 */
export function bridgeAllowed(raw: string, webOrigin: string): boolean {
  const url = parse(raw);
  return !!url && url.origin === webOrigin && isIdePath(url.pathname);
}

function hostMatches(host: string, pattern: string): boolean {
  if (pattern.startsWith("*.")) {
    const base = pattern.slice(2);
    return host.endsWith(`.${base}`) && host.length > base.length + 1;
  }
  return host === pattern;
}

/** The auth hosts: the defaults plus a comma-separated OCTONOTE_AUTH_HOSTS. */
export function authHosts(extra: string | undefined): string[] {
  const more = (extra ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return [...DEFAULT_AUTH_HOSTS, ...more];
}

function isAuthServer(url: URL, hosts: string[], webOrigin: string): boolean {
  if (!url.pathname.startsWith(AUTH_PATH_PREFIX)) return false;
  // Local Supabase runs on 127.0.0.1:54321 next to a local web app.
  if (url.protocol === "http:" && isLoopback(url)) {
    const web = parse(webOrigin);
    return !!web && isLoopback(web);
  }
  if (url.protocol !== "https:") return false;
  return hosts.some((p) => hostMatches(url.hostname.toLowerCase(), p));
}

/**
 * A Supabase auth page that may load in the window: one of the auth hosts
 * (https only; loopback too while developing locally), /auth/v1/ paths only.
 */
export function isAuthUrl(
  raw: string,
  hosts: string[],
  webOrigin: string,
): boolean {
  const url = parse(raw);
  return !!url && isAuthServer(url, hosts, webOrigin);
}

/** Where social sign-in comes back to the app (allow-listed in Supabase as octonote://**). */
export const AUTH_CALLBACK_DEEP_LINK = "octonote://auth/callback";

/**
 * Social sign-in goes to the system browser: Google refuses to sign in inside
 * an embedded browser, and the user's own browser is where they're already
 * signed in to their provider. When the window is about to open Supabase's
 * /auth/v1/authorize (what signInWithOAuth navigates to) with a redirect back
 * to our /auth/callback, this returns the same URL redirecting to
 * octonote://auth/callback instead — the deep link then loads
 * <web>/auth/callback?code=… in the window, which finishes the PKCE exchange
 * with the verifier cookie only this window has. Null for anything else.
 */
export function systemBrowserSignIn(
  raw: string,
  policy: { webOrigin: string; authHosts: string[] },
): string | null {
  const url = parse(raw);
  if (!url || !isAuthServer(url, policy.authHosts, policy.webOrigin))
    return null;
  if (url.pathname !== `${AUTH_PATH_PREFIX}authorize`) return null;
  if (!url.searchParams.get("provider")) return null;
  const back = parse(url.searchParams.get("redirect_to") ?? "");
  if (
    !back ||
    back.origin !== policy.webOrigin ||
    back.pathname !== "/auth/callback"
  )
    return null;
  const next = back.searchParams.get("next") ?? "/ide";
  const callback = new URL(AUTH_CALLBACK_DEEP_LINK);
  callback.searchParams.set("next", next);
  url.searchParams.set("redirect_to", callback.toString());
  return url.toString();
}

/** Only web links may be handed to the system browser (never file:, javascript:, custom schemes). */
export function canOpenExternally(raw: string): boolean {
  const url = parse(raw);
  return !!url && (url.protocol === "https:" || url.protocol === "http:");
}

export type NavigationDecision = "allow" | "external" | "deny";

/** What to do when the window is about to show `raw`. */
export function navigationDecision(
  raw: string,
  policy: { webOrigin: string; authHosts: string[] },
): NavigationDecision {
  if (isAppUrl(raw, policy.webOrigin)) return "allow";
  if (isAuthUrl(raw, policy.authHosts, policy.webOrigin)) return "allow";
  if (canOpenExternally(raw)) return "external";
  return "deny";
}

export const DEEP_LINK_SCHEME = "octonote";

/**
 * The only pages a deep link may open: the IDE, the item pages, the workspace,
 * and the sign-in callback. Never the token-in-fragment handoffs
 * (/embed/enter, /support-enter, /admin-enter) or /cli/connect: any website
 * can fire an octonote:// link, so one of those would sign the app into
 * someone else's account or approve something the user never asked for.
 * The callback is safe: its PKCE code only works with the verifier cookie this
 * window made when it started that sign-in.
 */
const DEEP_LINK_PATHS =
  /^\/(ide|workspace|n|c|d|stack|project)(\/|$)|^\/auth\/callback$/;

/**
 * octonote://n/pag_123 → <web>/n/pag_123 (also octonote:///n…). Host and
 * path become the path on the web origin; the result is always on that origin,
 * so a link can never point the window somewhere else. The query is kept, the
 * fragment never is (it's where tokens travel).
 *
 * A link into the IDE always lands on plain /ide, with no query and no
 * subpath: the IDE is the one page with the local-terminal bridge, and
 * `?open=<id>` would let any website make it render content someone else
 * wrote (a note shared by link) in that same document. Item links still
 * work: /n, /c, /d, /stack and /project open the item's own page, which
 * never has the bridge.
 */
export function deepLinkToAppUrl(raw: string, web: URL): string | null {
  const url = parse(raw);
  if (!url || url.protocol !== `${DEEP_LINK_SCHEME}:`) return null;
  const path = `/${[url.hostname, url.pathname.replace(/^\/+/, "")].filter(Boolean).join("/")}`;
  if (path.startsWith("//") || path.includes("\\")) return null;
  const target = new URL(path + url.search, web);
  if (target.origin !== web.origin) return null;
  // Check the path as the browser will see it (after dot segments and %-decoding of the host part).
  if (!DEEP_LINK_PATHS.test(target.pathname)) return null;
  if (isIdePath(target.pathname)) return new URL("/ide", web).toString();
  return target.toString();
}

/** The deep link in a list of process arguments (Windows/Linux pass it on the command line). */
export function deepLinkFromArgv(argv: readonly string[]): string | null {
  return argv.find((a) => a.startsWith(`${DEEP_LINK_SCHEME}://`)) ?? null;
}
