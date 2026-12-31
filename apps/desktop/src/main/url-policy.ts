/**
 * Which URLs the desktop window may show, which go to the system browser, and
 * how octonote:// deep links map onto the web app. Pure functions (no Electron
 * imports) so the tests cover them directly.
 *
 * The rule that matters: only pages on the Octonote web origin get the preload
 * bridge (local terminals). Sign-in providers may load in the window (the
 * OAuth round trip has to come back to it) but never get the bridge; anything
 * else opens in the system browser, and only when it is http(s).
 */

export const DEFAULT_WEB_URL = "https://octonote.ai";

/** Sign-in hosts the OAuth round trip passes through (Supabase, then Google / Apple / Microsoft). */
export const DEFAULT_AUTH_HOSTS = [
  "auth.octonote.ai",
  "*.supabase.co",
  "accounts.google.com",
  "appleid.apple.com",
  "login.microsoftonline.com",
  "login.live.com",
];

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

/** A sign-in page that may load in the window (https only; loopback too while developing locally). */
export function isAuthUrl(
  raw: string,
  hosts: string[],
  webOrigin: string,
): boolean {
  const url = parse(raw);
  if (!url) return false;
  // Local Supabase runs on 127.0.0.1:54321 next to a local web app.
  if (url.protocol === "http:" && isLoopback(url)) {
    const web = parse(webOrigin);
    return !!web && isLoopback(web);
  }
  if (url.protocol !== "https:") return false;
  return hosts.some((p) => hostMatches(url.hostname.toLowerCase(), p));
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
 * octonote://ide/stk_123 → <web>/ide/stk_123 (also octonote:///ide…). Host and
 * path become the path on the web origin; the result is always on that origin,
 * so a link can never point the window somewhere else.
 */
export function deepLinkToAppUrl(raw: string, web: URL): string | null {
  const url = parse(raw);
  if (!url || url.protocol !== `${DEEP_LINK_SCHEME}:`) return null;
  const path = `/${[url.hostname, url.pathname.replace(/^\/+/, "")].filter(Boolean).join("/")}`;
  if (path.startsWith("//") || path.includes("\\")) return null;
  const target = new URL(path + url.search + url.hash, web);
  return target.origin === web.origin ? target.toString() : null;
}

/** The deep link in a list of process arguments (Windows/Linux pass it on the command line). */
export function deepLinkFromArgv(argv: readonly string[]): string | null {
  return argv.find((a) => a.startsWith(`${DEEP_LINK_SCHEME}://`)) ?? null;
}
