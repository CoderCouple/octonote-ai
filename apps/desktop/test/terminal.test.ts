import { describe, expect, it } from "vitest";
import { MAX_INPUT_BYTES, MAX_SESSIONS } from "../src/shared/contract";
import {
  TerminalManager,
  type SessionSink,
  type TerminalDeps,
} from "../src/main/terminal";
import { splitInput } from "../src/main/terminal-env";

interface FakePty {
  writes: string[];
  killed: boolean;
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** A manager on a fake node-pty, with a userPath the test resolves when it wants. */
function setup(opts: { latePath?: Promise<string>; failSpawns?: number } = {}) {
  const spawned: FakePty[] = [];
  let failSpawns = opts.failSpawns ?? 0;
  const deps: TerminalDeps = {
    loadPty: () => ({
      spawn: (() => {
        if (failSpawns > 0) {
          failSpawns -= 1;
          throw new Error("posix_spawnp failed");
        }
        const p: FakePty = { writes: [], killed: false };
        spawned.push(p);
        return {
          write: (d: string) => p.writes.push(d),
          resize: () => {},
          kill: () => {
            p.killed = true;
          },
          onData: () => ({ dispose() {} }),
          onExit: () => ({ dispose() {} }),
        };
      }) as never,
    }),
    userPath: () => opts.latePath ?? Promise.resolve("/usr/bin:/bin"),
    fs: { isDirectory: () => false, isExecutable: () => false },
    home: () => "/home/me",
    launchDir: () => null,
    env: () => ({ SHELL: "/bin/zsh" }),
    platform: "darwin",
  };
  const manager = new TerminalManager({ data: "d", exit: "e" }, "0.1.0", deps);
  return { manager, spawned };
}

function sink(id = 1): SessionSink & { destroyed: boolean } {
  const s = {
    id,
    destroyed: false,
    isDestroyed: () => s.destroyed,
    send: () => {},
  };
  return s;
}

describe("TerminalManager.open", () => {
  it("never starts more than the cap, even when opens race", async () => {
    const path = deferred<string>();
    const { manager, spawned } = setup({ latePath: path.promise });
    const owner = sink();
    const opens = Array.from({ length: MAX_SESSIONS + 3 }, () =>
      manager.open(owner, { cols: 80, rows: 24 }),
    );
    path.resolve("/usr/bin");
    const results = await Promise.allSettled(opens);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(
      MAX_SESSIONS,
    );
    expect(spawned).toHaveLength(MAX_SESSIONS);
  });

  it("frees the slot when an open fails", async () => {
    const { manager } = setup({ failSpawns: 2 });
    const owner = sink();
    await expect(manager.open(owner, { cols: 80, rows: 24 })).rejects.toThrow(
      /Couldn't start your shell/,
    );
    await expect(
      manager.open(owner, { cols: 80, rows: 24, command: "claude" }),
    ).rejects.toThrow(/Couldn't start claude/);
    const ids = await Promise.all(
      Array.from({ length: MAX_SESSIONS }, () =>
        manager.open(owner, { cols: 80, rows: 24 }),
      ),
    );
    expect(new Set(ids).size).toBe(MAX_SESSIONS);
  });

  it("starts nothing when the page navigated while it waited for the PATH", async () => {
    const path = deferred<string>();
    const { manager, spawned } = setup({ latePath: path.promise });
    const owner = sink();
    const open = manager.open(owner, { cols: 80, rows: 24 });
    manager.closeAllFor(owner.id); // did-start-navigation
    path.resolve("/usr/bin");
    await expect(open).rejects.toThrow(/page changed/);
    expect(spawned).toHaveLength(0);
    // The new page can open its own.
    await expect(
      manager.open(owner, { cols: 80, rows: 24 }),
    ).resolves.toBeTypeOf("string");
  });

  it("starts nothing for a closed window or after quit", async () => {
    const a = setup();
    const gone = sink();
    gone.destroyed = true;
    await expect(
      a.manager.open(gone, { cols: 80, rows: 24 }),
    ).rejects.toThrow();
    expect(a.spawned).toHaveLength(0);

    const path = deferred<string>();
    const b = setup({ latePath: path.promise });
    const open = b.manager.open(sink(), { cols: 80, rows: 24 });
    b.manager.closeAll();
    path.resolve("/usr/bin");
    await expect(open).rejects.toThrow();
    expect(b.spawned).toHaveLength(0);
  });
});

describe("TerminalManager.write", () => {
  it("splits a large paste into 64 KB pieces instead of dropping it", async () => {
    const { manager, spawned } = setup();
    const owner = sink();
    const id = await manager.open(owner, { cols: 80, rows: 24 });
    const paste = "é".repeat(200_000); // 400 KB of UTF-8
    manager.write(owner, id, paste);
    const writes = spawned[0]!.writes;
    expect(writes.length).toBeGreaterThan(1);
    expect(writes.join("")).toBe(paste);
    for (const w of writes)
      expect(Buffer.byteLength(w)).toBeLessThanOrEqual(MAX_INPUT_BYTES);
  });

  it("refuses absurd writes and other windows' sessions", async () => {
    const { manager, spawned } = setup();
    const owner = sink(1);
    const id = await manager.open(owner, { cols: 80, rows: 24 });
    manager.write(owner, id, "x".repeat(5 * 1024 * 1024));
    manager.write(sink(2), id, "ls\r");
    expect(spawned[0]!.writes).toEqual([]);
    manager.write(owner, id, "ls\r");
    expect(spawned[0]!.writes).toEqual(["ls\r"]);
  });
});

describe("splitInput", () => {
  it("keeps small input whole", () => {
    expect(splitInput("abc", 64)).toEqual(["abc"]);
    expect(splitInput("", 64)).toEqual([]);
  });

  it("never cuts a surrogate pair", () => {
    const text = "a" + "😀".repeat(50);
    const pieces = splitInput(text, 16);
    expect(pieces.join("")).toBe(text);
    for (const p of pieces) {
      expect(Buffer.byteLength(p)).toBeLessThanOrEqual(16);
      const last = p.charCodeAt(p.length - 1);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
    }
  });
});
