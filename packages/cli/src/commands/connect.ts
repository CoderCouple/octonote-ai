/**
 * `octonote connect`: lets the browser (octonote.ai, signed in as you) open
 * terminals on this computer — a shell, or Claude Code / Codex / Gemini CLI
 * already pointed at a project. Runs until Ctrl+C; every terminal it started
 * ends with it. It only ever runs because a person started it: never from
 * login or setup, and without a terminal attached it needs --yes.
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
      case "disconnected":
        return `Lost the connection to Octonote; retrying in ${Math.ceil(e.retryInMs / 1000)}s.`;
      case "session_opened":
        return `→ Opened ${e.command ?? "a terminal"} in ${tilde(e.cwd)}`;
      case "session_exited":
        return `  A terminal closed (exit code ${e.code}).`;
      case "session_refused":
        return `✗ Refused a terminal: ${e.reason}`;
      case "relay_error":
        return `✗ Octonote: ${e.message}`;
      case "stopped":
        return e.reason === "unauthorized" ? null : "Stopped. Every terminal it opened has ended.";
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
    .option(
      "--yes",
      "start without a terminal attached (from a script you run yourself)",
    )
    .action(
      action(async (ctx, opts: { dir?: string; yes?: boolean }) => {
        // Browsers get to run commands here, so a person starts this on purpose.
        if (!process.stdin.isTTY && !opts.yes)
          throw usage(
            "`octonote connect` lets your browser run commands on this computer, so you start it yourself.",
            "Run it in a terminal (it says what it allows and waits for Ctrl+C), or pass --yes from a script you trust.",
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
