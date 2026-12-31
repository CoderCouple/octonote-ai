import type { Via } from "../types";

const AGENT_NAMES: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "gemini-cli": "Gemini CLI",
  // Older terminal hosts sent the command name.
  claude: "Claude Code",
  gemini: "Gemini CLI",
};

/** "Claude Code", "Codex"; an unknown agent keeps the name it sent. */
export function agentName(agent: string): string {
  return AGENT_NAMES[agent] ?? agent;
}

/**
 * Who saved it: "You", "Payal", "Claude Code for Sunil" (an agent working
 * for someone), "Sunil via the CLI".
 */
export function whoLabel(
  by: { id: string; name: string } | null,
  via: Via,
  agent: string | null,
  myUserId: string | null,
): string {
  // An agent is named with the person it works for, even when that's you.
  if (agent) return `${agentName(agent)} for ${by?.name ?? "someone"}`;
  const name = by && by.id === myUserId ? "You" : (by?.name ?? "Someone");
  if (via === "cli") return `${name} via the CLI`;
  if (via === "mcp") return `${name} via an assistant app`;
  if (via === "mobile") return `${name} on mobile`;
  return name;
}

/** "Just now", "5 min ago", "3 h ago", "Yesterday", "4 days ago", then a date. */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(new Date(iso).getFullYear() !== new Date(now).getFullYear() ? { year: "numeric" } : {}),
  });
}
