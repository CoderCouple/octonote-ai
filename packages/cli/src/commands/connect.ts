/**
 * `octonote connect`: lets the browser (octonote.ai, signed in as you) open
 * terminals on this computer — a shell, or Claude Code / Codex / Gemini CLI
 * already pointed at a project. Runs until Ctrl+C; every terminal it started
 * ends with it. It only ever runs because a person started it: never from
 * login or setup, never from inside an agent (Claude Code, Codex, Gemini CLI,
 * or a terminal this command opened for one), and without a terminal
 * attached only with OCTONOTE_CONNECT_CONFIRM=1 set by whoever runs it.
 * (A browser session able to open shells here is code execution on this
 * computer, so an agent talked into running this must not be able to.)
 *
 * Output: readable lines on stderr for people; when piped, one JSON status
 * line per event on stdout ({"event":"connected",…}), so a wrapper can follow.
 */
import { hostname } from "node:os";
import type { Command } from "commander";
import { hostId } from "../core/config.js";
import { CliError, usage } from "../core/errors.js";
import { outputMode } from "../core/output.js";
import { loadNodePty, type PtyLoader } from "../core/pty.js";
import { action } from "../core/run.js";
import {
  relayUrl,
  resolveCwd,
  TerminalHost,
  type HostEvent,
} from "../core/terminal-host.js";
import { VERSION } from "../version.js";

/** Tests swap node-pty for a fake. */
let ptyLoader: PtyLoader = loadNodePty;
export function setPtyLoader(loader: PtyLoader | null) {
  ptyLoader = loader ?? loadNodePty;
}

/** Variables agents set in the shells they run commands in. */
export const AGENT_ENV_MARKERS = [
  "OCTONOTE_AGENT",
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CODEX_SANDBOX",
  "GEMINI_CLI",
] as const;

/** Starting without a terminal attached: set on purpose, never documented for agents. */
const CONFIRM_ENV = "OCTONOTE_CONNECT_CONFIRM";

const tilde = (dir: string) => {
  const home = process.env.HOME;
  return home && (dir === home || dir.startsWith(`${home}/`))
    ? `~${dir.slice(home.length)}`
    : dir;
};

/** One line per event: JSON when piped, words in a terminal. */
function report(e: HostEvent) {
  if (outputMode() === "json") {
    process.stdout.write(`${JSON.stringify(e)}\n`);
    return;
  }
  const line = (() => {
    switch (e.event) {
      case "connecting":
        return e.attempt ? "Reconnecting…" : null;
      case "connected":
        return `✓ Connected as "${e.name}". Waiting for your browser…`;
      case "disconnected": {
        const why = e.reason ? ` (${e.reason})` : "";
        const ended = e.endedSessions
          ? ` ${e.endedSessions === 1 ? "Its terminal" : `Its ${e.endedSessions} terminals`} ended.`
          : "";
        return `Lost the connection to Octonote${why}; retrying in ${Math.ceil(e.retryInMs / 1000)}s.${ended}`;
      }
      case "session_opened":
        return `→ Opened ${e.command ?? "a terminal"} in ${tilde(e.cwd)}`;
      case "session_exited":
        return `  A terminal closed (exit code ${e.code}).`;
      case "session_refused":
        return `✗ Refused a terminal: ${e.reason}`;
      case "relay_error":
        return `✗ Octonote: ${e.message}`;
      case "stopped":
        return ["unauthorized", "replaced", "protocol"].includes(e.reason) ? null : "Stopped. Every terminal it opened has ended.";
    }
  })();
  if (line) process.stderr.write(`${line}\n`);
}

export function registerConnect(program: Command) {
  program
    .command("connect")
    .description(
      "Let your browser open terminals (and Claude Code, Codex or Gemini CLI) on this computer — until you press Ctrl+C",
    )
    .option("--dir <path>", "folder terminals start in (default: this one)")
    .action(
      action(async (ctx, opts: { dir?: string }) => {
        // Browsers get to run commands here, so a person starts this on
        // purpose — never an agent, whatever it was asked to do.
        const marker = AGENT_ENV_MARKERS.find((k) => process.env[k]);
        if (marker)
          throw new CliError(
            "`octonote connect` can't be started by an agent: it lets your browser run commands on this computer.",
            "AGENT_NOT_ALLOWED",
            { hint: "Run it yourself in a terminal of your own, outside Claude Code, Codex or Gemini CLI." },
          );
        if (!process.stdin.isTTY && process.env[CONFIRM_ENV] !== "1")
          throw usage(
            "`octonote connect` lets your browser run commands on this computer, so you start it yourself.",
            "Run it in a terminal: it says what it allows and waits for Ctrl+C.",
          );
        const dir = resolveCwd(opts.dir ?? process.cwd(), process.cwd());
        if (!dir) throw usage(`No folder ${opts.dir} here.`);
        const pty = await ptyLoader();
        const me = await ctx.me();
        const token = ctx.config.token!;
        const host = new TerminalHost({
          url: relayUrl(ctx.config.apiUrl),
          token,
          apiUrl: ctx.config.apiUrl,
          hostId: await hostId(),
          name: hostname(),
          platform: process.platform,
          dir,
          pty,
          onEvent: report,
          userAgent: `octonote-cli/${VERSION}`,
          // A refused sign-in: is the token still good, or was it revoked?
          checkAuth: () =>
            ctx.api.get("/me").then(
              () => true,
              (err) => !(err instanceof CliError && err.code === "UNAUTHORIZED"),
            ),
        });

        // Said every time, before anything connects.
        process.stderr.write(
          `Browsers signed in as ${me.user.email} can open terminals on this computer. Ctrl+C to stop.\n` +
            `Terminals start in ${tilde(dir)} and can use Octonote as you.\n`,
        );

        const stop = () => host.stop("signal");
        const killOnExit = () => host.killAll();
        process.on("SIGINT", stop);
        process.on("SIGTERM", stop);
        process.on("SIGHUP", stop);
        process.on("exit", killOnExit);
        try {
          await host.run();
        } finally {
          process.off("SIGINT", stop);
          process.off("SIGTERM", stop);
          process.off("SIGHUP", stop);
          process.off("exit", killOnExit);
        }
      }),
    );
}
