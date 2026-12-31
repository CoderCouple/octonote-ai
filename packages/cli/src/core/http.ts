/**
 * The CLI's only door to Octonote: the public JSON API, with a bearer token.
 * Unwraps the API's `{ success, result, errorCode, message }` envelope and
 * turns every failure into a CliError with a stable code. Safe reads retry
 * on network errors and 502/503/504; writes never retry (no duplicates).
 */
import { CliError } from "./errors.js";

export interface HttpOptions {
  apiUrl: string;
  token: string | null;
  /** Per request; default 30s (markdown conversion of big notes can take a moment). */
  timeoutMs?: number;
  userAgent?: string;
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Per request: AI calls (compose, generate) take far longer than the default. */
export interface RequestOptions {
  timeoutMs?: number;
}

export class ApiClient {
  constructor(private readonly opts: HttpOptions) {}

  get<T>(path: string) {
    return this.request<T>("GET", path);
  }
  post<T>(path: string, body?: unknown, opts?: RequestOptions) {
    return this.request<T>("POST", path, body, opts);
  }
  put<T>(path: string, body?: unknown, opts?: RequestOptions) {
    return this.request<T>("PUT", path, body, opts);
  }
  patch<T>(path: string, body?: unknown, opts?: RequestOptions) {
    return this.request<T>("PATCH", path, body, opts);
  }
  delete<T>(path: string, body?: unknown, opts?: RequestOptions) {
    return this.request<T>("DELETE", path, body, opts);
  }

  /** A binary download (an image), retried like any read. */
  async bytes(path: string): Promise<Buffer> {
    return this.request<Buffer>("GET", path, undefined, { binary: true });
  }

  async request<T>(
    method: Method,
    path: string,
    body?: unknown,
    opts: RequestOptions & { binary?: boolean } = {},
  ): Promise<T> {
    const attempts = method === "GET" ? 3 : 1;
    let last: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        return await this.once<T>(method, path, body, opts);
      } catch (err) {
        last = err;
        const retryable =
          err instanceof CliError &&
          (err.code === "NETWORK" ||
            [502, 503, 504].includes(err.opts.status ?? 0));
        if (!retryable || i === attempts - 1) throw err;
        await new Promise((r) => setTimeout(r, 400 * 2 ** i));
      }
    }
    throw last;
  }

  private async once<T>(
    method: Method,
    path: string,
    body?: unknown,
    opts: RequestOptions & { binary?: boolean } = {},
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.opts.apiUrl}${path}`, {
        method,
        headers: {
          accept: opts.binary ? "image/png, application/json" : "application/json",
          "user-agent": this.opts.userAgent ?? "octonote-cli",
          // Lets open editors say "changed by Sunil via Claude Code".
          ...(AGENT ? { "x-octonote-agent": AGENT } : {}),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
          ...(this.opts.token
            ? { authorization: `Bearer ${this.opts.token}` }
            : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(
          opts.timeoutMs ?? this.opts.timeoutMs ?? 30_000,
        ),
      });
    } catch (err) {
      const timedOut = err instanceof Error && err.name === "TimeoutError";
      throw new CliError(
        timedOut
          ? "Octonote took too long to answer."
          : `Couldn't reach Octonote at ${this.opts.apiUrl}.`,
        "NETWORK",
        { hint: "Check your connection (or OCTONOTE_API_URL) and try again." },
      );
    }
    if (res.status === 204) return undefined as T;
    if (opts.binary && res.ok)
      return Buffer.from(await res.arrayBuffer()) as T;
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // Not JSON (a proxy error page, say): reported below by status.
    }
    const envelope = isEnvelope(json) ? json : null;
    if (res.ok && (!envelope || envelope.success))
      return (envelope ? envelope.result : json) as T;
    throw toCliError(res.status, envelope, text);
  }
}

interface Envelope {
  success: boolean;
  result: unknown;
  statusCode: number;
  message: string;
  errorCode?: string;
  extra?: Record<string, unknown>;
}

function isEnvelope(v: unknown): v is Envelope {
  return (
    typeof v === "object" &&
    v !== null &&
    "success" in v &&
    "statusCode" in v &&
    "message" in v
  );
}

/**
 * The agent running this CLI, best effort, from the environment its shell
 * sets (same rules as @octonote/shared agentFromEnv; the CLI has no private deps).
 */
export function agentFromEnv(env: Record<string, string | undefined>): string | null {
  if (env.OCTONOTE_AGENT) return env.OCTONOTE_AGENT.replace(/[^\w.:-]/g, "").slice(0, 40) || null;
  if (env.CLAUDECODE === "1" || env.CLAUDE_CODE_ENTRYPOINT) return "claude-code";
  if (env.CODEX_SANDBOX) return "codex";
  if (env.GEMINI_CLI) return "gemini-cli";
  return null;
}
const AGENT = agentFromEnv(process.env);

export function toCliError(
  status: number,
  envelope: Envelope | null,
  raw: string,
): CliError {
  const extra = envelope?.extra ?? {};
  // A specific code from the API (e.g. MERMAID_INVALID, WEB_SESSION_REQUIRED) wins over the generic one.
  const specific = typeof extra.code === "string" ? extra.code : null;
  const message =
    envelope?.message || raw.slice(0, 200) || `Request failed (${status}).`;
  const code =
    specific ??
    (status === 401
      ? "UNAUTHORIZED"
      : status === 402
        ? "PLAN_LIMIT"
        : status === 403
          ? "FORBIDDEN"
          : status === 404
            ? "NOT_FOUND"
            : status >= 500
              ? "SERVER_ERROR"
              : (envelope?.errorCode ?? "BAD_REQUEST"));
  const hint =
    code === "UNAUTHORIZED"
      ? "Your sign-in expired or was revoked. Run `octonote login` (or set a fresh OCTONOTE_TOKEN)."
      : code === "PLAN_LIMIT"
        ? "This workspace reached the Free plan limit. Upgrade at Settings → Plan & billing."
        : code === "NOT_FOUND"
          ? "Check the id — it may be deleted, or not shared with you."
          : code === "WEB_SESSION_REQUIRED"
            ? "Do this in the web app, signed in."
            : code === "STALE_REVISION"
              ? "It changed since you pulled it. Run `note pull` again and redo your edit, or push with --force to overwrite."
              : undefined;
  return new CliError(message, code, {
    status,
    hint,
    details: Object.keys(extra).length ? extra : undefined,
  });
}
