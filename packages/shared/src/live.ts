/**
 * Live updates: open editors learn when an item they show was changed
 * somewhere else (another tab, the CLI, an assistant app, an agent) and
 * reload it or ask, instead of saving over it.
 *
 * GET /live?items=<id>,<id> streams `data: <LiveEvent JSON>` lines (SSE).
 */
import { z } from "zod";

/** Header an editor sends on its saves: a random id per open tab, echoed in events so it can skip its own. */
export const SESSION_HEADER = "x-octonote-session";

/** Optional header naming the agent behind a CLI request ("claude-code", "codex", "gemini-cli"…). */
export const AGENT_HEADER = "x-octonote-agent";

/** Most items one live stream can follow. */
export const LIVE_MAX_ITEMS = 50;

export const LIVE_KINDS = ["page", "canvas", "deck"] as const;
export type LiveKind = (typeof LIVE_KINDS)[number];

/** Where a change came from, as shown to people ("Sunil via Claude Code"). */
export const LiveOriginSchema = z.object({
  userId: z.string().nullable(),
  /** The person's display name; null when they have none. */
  name: z.string().nullable(),
  /** web | mobile | cli | mcp */
  via: z.string(),
  /** The agent behind the CLI, when it said ("claude-code", "codex", "gemini-cli"). */
  agent: z.string().nullable(),
  /** The tab that saved it (SESSION_HEADER), so that tab can skip its own change. */
  session: z.string().nullable(),
});
export type LiveOrigin = z.infer<typeof LiveOriginSchema>;

export const LiveEventSchema = z.discriminatedUnion("type", [
  /** The stream is open; `items` are the ids it follows (ones you can't view are left out). */
  z.object({ type: z.literal("ready"), items: z.array(z.string()) }),
  z.object({
    type: z.literal("change"),
    kind: z.enum(LIVE_KINDS),
    id: z.string(),
    /** e.g. page.update, canvas.update, page.delete */
    action: z.string(),
    /** The item's revision after the change; null when its content didn't change (a rename). */
    revision: z.number().int().nullable(),
    /** Fields the change touched (document, title, …). */
    fields: z.array(z.string()),
    origin: LiveOriginSchema,
    at: z.string(),
  }),
]);
export type LiveEvent = z.infer<typeof LiveEventSchema>;

/** Error code of a save refused because the item changed since `baseRevision`. */
export const STALE_REVISION = "STALE_REVISION";

/** Agent names for AGENT_HEADER, from the environment an agent's shell sets (best effort). */
export function agentFromEnv(env: Record<string, string | undefined>): string | null {
  if (env.OCTONOTE_AGENT) return env.OCTONOTE_AGENT.slice(0, 40);
  if (env.CLAUDECODE === "1" || env.CLAUDE_CODE_ENTRYPOINT) return "claude-code";
  if (env.CODEX_SANDBOX) return "codex";
  if (env.GEMINI_CLI) return "gemini-cli";
  return null;
}
