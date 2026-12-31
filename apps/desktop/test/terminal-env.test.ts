import { describe, expect, it } from "vitest";
import {
  buildTerminalEnv,
  fallbackPath,
  findOnPath,
  parseOpenOptions,
  parseShellPath,
  PATH_MARKER,
  projectFolderName,
  launchDirFrom,
  resolveCwd,
  spawnTarget,
  type FsProbe,
} from "../src/main/terminal-env";

function fakeFs(dirs: string[], exes: string[] = []): FsProbe {
  return {
    isDirectory: (p) => dirs.includes(p),
    isExecutable: (p) => exes.includes(p),
  };
}

describe("parseOpenOptions", () => {
  it("accepts the contract's shape", () => {
    expect(
      parseOpenOptions({
        cols: 120,
        rows: 40,
        cwd: "/tmp",
        command: "claude",
        project: { id: "ntb_1", name: "Research" },
      }),
    ).toEqual({
      cols: 120,
      rows: 40,
      cwd: "/tmp",
      command: "claude",
      project: { id: "ntb_1", name: "Research" },
    });
    expect(parseOpenOptions({ cols: 80, rows: 24 })).toEqual({
      cols: 80,
      rows: 24,
      cwd: null,
      command: null,
      project: null,
    });
  });

  it("clamps sizes", () => {
    const o = parseOpenOptions({ cols: 1e9, rows: -5 });
    expect(o.cols).toBe(1000);
    expect(o.rows).toBe(1);
    expect(parseOpenOptions({ cols: Number.NaN, rows: "x" }).cols).toBe(80);
  });

  it("refuses anything that isn't one of the three agents", () => {
    expect(() =>
      parseOpenOptions({ cols: 80, rows: 24, command: "rm -rf ~" }),
    ).toThrow();
    expect(() =>
      parseOpenOptions({ cols: 80, rows: 24, command: "bash" }),
    ).toThrow();
    expect(() => parseOpenOptions(null)).toThrow();
    expect(() => parseOpenOptions({ cols: 80, rows: 24, cwd: 42 })).toThrow();
    expect(() =>
      parseOpenOptions({ cols: 80, rows: 24, cwd: "/tmp\0x" }),
    ).toThrow();
    expect(() =>
      parseOpenOptions({ cols: 80, rows: 24, project: { id: 1, name: "x" } }),
    ).toThrow();
  });
});

describe("resolveCwd", () => {
  const home = "/Users/me";

  it("uses the page's cwd when it is an existing absolute directory", () => {
    const fs = fakeFs(["/code/app", "/Users/me/Octonote/Research"]);
    expect(
      resolveCwd(
        { cwd: "/code/app", project: { id: "ntb_1", name: "Research" } },
        home,
        fs,
      ),
    ).toBe("/code/app");
  });

  it("falls back to ~/Octonote/<project> when it exists, else home", () => {
    const fs = fakeFs(["/Users/me/Octonote/Research"]);
    expect(
      resolveCwd(
        { cwd: "/missing", project: { id: "ntb_1", name: "Research" } },
        home,
        fs,
      ),
    ).toBe("/Users/me/Octonote/Research");
    expect(
      resolveCwd(
        { cwd: "relative/dir", project: null },
        home,
        fakeFs(["relative/dir"]),
      ),
    ).toBe(home);
    expect(
      resolveCwd(
        { cwd: null, project: { id: "ntb_2", name: "Other" } },
        home,
        fs,
      ),
    ).toBe(home);
  });

  it("never lets a project name climb out of ~/Octonote", () => {
    const fs = fakeFs(["/Users/me", "/Users/me/Octonote/..", "/etc"]);
    expect(
      resolveCwd({ cwd: null, project: { id: "ntb_1", name: ".." } }, home, fs),
    ).toBe(home);
    expect(projectFolderName("../../etc")).toBeNull();
    expect(projectFolderName("a/b")).toBeNull();
    expect(projectFolderName("  Q1 plan ")).toBe("Q1 plan");
  });

  it("uses the folder the app was started from before the project folder", () => {
    const fs = fakeFs(["/code/app", "/Users/me/Octonote/Research"]);
    const project = { id: "ntb_1", name: "Research" };
    expect(resolveCwd({ cwd: null, project }, home, fs, "/code/app")).toBe("/code/app");
    expect(resolveCwd({ cwd: null, project }, home, fs, "/gone")).toBe("/Users/me/Octonote/Research");
  });

  it("knows the launch folder: INIT_CWD from pnpm, never / from the Dock", () => {
    expect(launchDirFrom({ INIT_CWD: "/code/app" }, "/repo/apps/desktop")).toBe("/code/app");
    expect(launchDirFrom({}, "/code/app")).toBe("/code/app");
    expect(launchDirFrom({}, "/")).toBeNull();
    expect(launchDirFrom({ OCTONOTE_TERMINAL_DIR: "/w", INIT_CWD: "/x" }, "/")).toBe("/w");
    expect(launchDirFrom({ OCTONOTE_TERMINAL_DIR: "rel" }, "/")).toBeNull();
  });
});

describe("buildTerminalEnv", () => {
  const base = {
    HOME: "/Users/me",
    SHELL: "/bin/zsh",
    PATH: "/usr/bin:/bin",
    ELECTRON_RUN_AS_NODE: "1",
    ELECTRON_NO_ATTACH_CONSOLE: "1",
    NODE_OPTIONS: "--inspect",
    OCTONOTE_PROJECT: "ntb_stale",
    UNSET: undefined,
  };

  it("adds the project and agent, and the login PATH", () => {
    const env = buildTerminalEnv(
      base,
      { command: "codex", project: { id: "ntb_1", name: "R" } },
      { path: "/opt/homebrew/bin:/usr/bin", version: "0.1.0" },
    );
    expect(env.OCTONOTE_PROJECT).toBe("ntb_1");
    expect(env.OCTONOTE_AGENT).toBe("codex");
    expect(env.PATH).toBe("/opt/homebrew/bin:/usr/bin");
    expect(env.TERM).toBe("xterm-256color");
    expect(env.TERM_PROGRAM).toBe("OctonoteDesktop");
    expect(env.HOME).toBe("/Users/me");
  });

  it("drops Electron's internals and stale Octonote values, and never adds a token", () => {
    const env = buildTerminalEnv(
      base,
      { command: null, project: null },
      { version: "0.1.0" },
    );
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.ELECTRON_NO_ATTACH_CONSOLE).toBeUndefined();
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect(env.OCTONOTE_PROJECT).toBeUndefined();
    expect(env.OCTONOTE_AGENT).toBeUndefined();
    expect(env.OCTONOTE_TOKEN).toBeUndefined();
    expect("UNSET" in env).toBe(false);
    expect(env.PATH).toBe("/usr/bin:/bin");
  });
});

describe("spawnTarget", () => {
  it("runs the agent, else the login shell", () => {
    expect(spawnTarget("claude", "darwin", { SHELL: "/bin/zsh" })).toEqual({
      file: "claude",
      args: [],
    });
    expect(
      spawnTarget(null, "darwin", { SHELL: "/opt/homebrew/bin/fish" }),
    ).toEqual({
      file: "/opt/homebrew/bin/fish",
      args: ["-l"],
    });
    expect(spawnTarget(null, "linux", {}).file).toBe("/bin/bash");
  });

  it("goes through cmd on Windows", () => {
    expect(
      spawnTarget("gemini", "win32", { COMSPEC: "C:\\Windows\\cmd.exe" }),
    ).toEqual({
      file: "C:\\Windows\\cmd.exe",
      args: ["/d", "/s", "/c", "gemini"],
    });
  });
});

describe("findOnPath", () => {
  it("finds executables on a POSIX PATH", () => {
    const fs = fakeFs([], ["/Users/me/.local/bin/claude"]);
    expect(
      findOnPath("claude", "/usr/bin::/Users/me/.local/bin", "darwin", fs),
    ).toBe(true);
    expect(
      findOnPath("codex", "/usr/bin:/Users/me/.local/bin", "darwin", fs),
    ).toBe(false);
    expect(findOnPath("claude", undefined, "darwin", fs)).toBe(false);
  });

  it("uses PATHEXT on Windows", () => {
    const fs = fakeFs([], ["C:\\npm\\codex.CMD"]);
    expect(
      findOnPath("codex", "C:\\Windows;C:\\npm", "win32", fs, ".EXE;.CMD"),
    ).toBe(true);
    expect(
      findOnPath("claude", "C:\\Windows;C:\\npm", "win32", fs, ".EXE;.CMD"),
    ).toBe(false);
  });
});

describe("login shell PATH", () => {
  it("reads the PATH between the markers, ignoring banners", () => {
    expect(parseShellPath(`Welcome!\n${PATH_MARKER}/a:/b${PATH_MARKER}`)).toBe(
      "/a:/b",
    );
    expect(parseShellPath("no markers")).toBeNull();
    expect(parseShellPath(`${PATH_MARKER}${PATH_MARKER}`)).toBeNull();
  });

  it("adds common install folders once", () => {
    const p = fallbackPath("/usr/bin:/bin", "/Users/me").split(":");
    expect(p.slice(0, 2)).toEqual(["/usr/bin", "/bin"]);
    expect(p).toContain("/opt/homebrew/bin");
    expect(p).toContain("/Users/me/.local/bin");
    expect(p.filter((x) => x === "/usr/bin")).toHaveLength(1);
  });
});
