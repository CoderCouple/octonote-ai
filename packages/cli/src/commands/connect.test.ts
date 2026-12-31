import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CliError } from "../core/errors.js";
import { loadNodePty, type PtyModule } from "../core/pty.js";
import { buildProgram } from "../index.js";
import { setPtyLoader } from "./connect.js";

let out: string;
let err: string;
let stdinTTY: boolean | undefined;

beforeEach(() => {
  process.env.OCTONOTE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "octonote-cli-"));
  process.env.OCTONOTE_TOKEN = "ont_tok";
  process.env.OCTONOTE_API_URL = "https://api.test";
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
  process.exitCode = undefined;
});

const run = (...args: string[]) =>
  buildProgram().exitOverride().parseAsync(["node", "octonote", "--json", ...args]);

describe("octonote connect", () => {
  it("won't start without a person at a terminal unless --yes", async () => {
    process.stdin.isTTY = false as unknown as true;
    await run("connect");
    expect(JSON.parse(out).error.code).toBe("USAGE");
    expect(process.exitCode).toBe(2);
  });

  it("says PTY_UNAVAILABLE when node-pty can't load", async () => {
    setPtyLoader(async () => {
      throw new CliError("Terminals need node-pty, which isn't installed.", "PTY_UNAVAILABLE");
    });
    await run("connect", "--yes");
    expect(JSON.parse(out).error.code).toBe("PTY_UNAVAILABLE");
  });

  it("refuses a --dir that doesn't exist", async () => {
    await run("connect", "--yes", "--dir", join(tmpdir(), "no-such-folder-octonote"));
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
