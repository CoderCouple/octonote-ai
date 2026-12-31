import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CliError } from "../core/errors.js";
import { loadNodePty, type PtyModule } from "../core/pty.js";
import { buildProgram } from "../index.js";
import { AGENT_ENV_MARKERS, setPtyLoader } from "./connect.js";

let out: string;
let err: string;
let stdinTTY: boolean | undefined;
let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
  process.env.OCTONOTE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "octonote-cli-"));
  process.env.OCTONOTE_TOKEN = "ont_tok";
  process.env.OCTONOTE_API_URL = "https://api.test";
  // These tests may themselves run inside an agent (Claude Code sets CLAUDECODE).
  savedEnv = {};
  for (const k of [...AGENT_ENV_MARKERS, "OCTONOTE_CONNECT_CONFIRM"]) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  out = "";
  err = "";
  stdinTTY = process.stdin.isTTY;
  vi.stubGlobal("fetch", async () =>
    new Response(
      JSON.stringify({
        success: true,
        statusCode: 200,
        message: "",
        result: { user: { id: "usr_1", name: "Me", email: "me@example.com" }, memberships: [] },
      }),
    ),
  );
  vi.spyOn(process.stdout, "write").mockImplementation((c) => ((out += String(c)), true));
  vi.spyOn(process.stderr, "write").mockImplementation((c) => ((err += String(c)), true));
  process.exitCode = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setPtyLoader(null);
  process.stdin.isTTY = stdinTTY as boolean;
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  process.exitCode = undefined;
});

const run = (...args: string[]) =>
  buildProgram().exitOverride().parseAsync(["node", "octonote", "--json", ...args]);

describe("octonote connect", () => {
  it("won't start without a person at a terminal", async () => {
    process.stdin.isTTY = false as unknown as true;
    await run("connect");
    expect(JSON.parse(out).error.code).toBe("USAGE");
    expect(process.exitCode).toBe(2);
  });

  it("has no --yes to skip that", () => {
    const connect = buildProgram().commands.find((c) => c.name() === "connect")!;
    expect(connect.options.map((o) => o.long)).toEqual(["--dir"]);
  });

  it.each(AGENT_ENV_MARKERS)("refuses to start from an agent (%s), even when confirmed", async (k) => {
    process.env[k] = k === "OCTONOTE_AGENT" ? "claude" : "1";
    process.env.OCTONOTE_CONNECT_CONFIRM = "1";
    process.stdin.isTTY = true;
    let loaded = false;
    setPtyLoader(async () => {
      loaded = true;
      throw new Error("must not get this far");
    });
    await run("connect");
    expect(JSON.parse(out).error.code).toBe("AGENT_NOT_ALLOWED");
    expect(process.exitCode).not.toBe(0);
    expect(loaded).toBe(false);
  });

  it("says PTY_UNAVAILABLE when node-pty can't load", async () => {
    setPtyLoader(async () => {
      throw new CliError("Terminals need node-pty, which isn't installed.", "PTY_UNAVAILABLE");
    });
    process.env.OCTONOTE_CONNECT_CONFIRM = "1";
    await run("connect");
    expect(JSON.parse(out).error.code).toBe("PTY_UNAVAILABLE");
  });

  it("refuses a --dir that doesn't exist", async () => {
    process.env.OCTONOTE_CONNECT_CONFIRM = "1";
    await run("connect", "--dir", join(tmpdir(), "no-such-folder-octonote"));
    expect(JSON.parse(out).error.code).toBe("USAGE");
  });
});

// The real node-pty, where it's installed and loads (it's optional).
const real: PtyModule | null = await loadNodePty().catch(() => null);
describe.skipIf(!real || process.platform === "win32")("node-pty", () => {
  it("runs a command at the size asked for", async () => {
    let text = "";
    const pty = real!.spawn("/bin/sh", ["-c", "echo hi $OCTONOTE_X; stty size"], {
      name: "xterm-256color",
      cols: 77,
      rows: 21,
      cwd: tmpdir(),
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", OCTONOTE_X: "yes" },
    });
    pty.onData((d) => (text += d));
    const code = await new Promise<number>((r) => pty.onExit((e) => r(e.exitCode)));
    expect(code).toBe(0);
    await vi.waitFor(() => expect(text).toContain("21 77"));
    expect(text).toContain("hi yes");
  });
});
