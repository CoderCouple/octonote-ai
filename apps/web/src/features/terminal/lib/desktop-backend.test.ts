import { describe, expect, it, vi } from "vitest";
import { getDesktopBridge, type OctonoteDesktopBridge } from "../desktop-bridge";
import { DesktopBackend } from "./desktop-backend";
import { OutputBuffer } from "./output-buffer";

/** The preload bridge stand-in: the test plays the desktop app's side. */
function fakeBridge() {
  const dataCbs = new Set<(id: string, data: string) => void>();
  const exitCbs = new Set<(id: string, code: number) => void>();
  let n = 0;
  const bridge = {
    version: "0.1.0",
    platform: "darwin",
    terminal: {
      open: vi.fn(async () => `pty-${++n}`),
      write: vi.fn(),
      resize: vi.fn(),
      close: vi.fn(),
      onData: (cb: (id: string, data: string) => void) => {
        dataCbs.add(cb);
        return () => dataCbs.delete(cb);
      },
      onExit: (cb: (id: string, code: number) => void) => {
        exitCbs.add(cb);
        return () => exitCbs.delete(cb);
      },
    },
    agents: { detect: vi.fn(async () => ({ claude: true, codex: false, gemini: false })) },
  } satisfies OctonoteDesktopBridge;
  return {
    bridge,
    emitData: (id: string, data: string) => dataCbs.forEach((cb) => cb(id, data)),
    emitExit: (id: string, code: number) => exitCbs.forEach((cb) => cb(id, code)),
    listeners: () => dataCbs.size + exitCbs.size,
  };
}

describe("DesktopBackend", () => {
  it("opens through the bridge with every option filled in", async () => {
    const fake = fakeBridge();
    const backend = new DesktopBackend(fake.bridge);
    const id = await backend.open({ cols: 90, rows: 20, command: "codex", project: { id: "ntb_1", name: "R" } });
    expect(id).toBe("pty-1");
    expect(fake.bridge.terminal.open).toHaveBeenCalledWith({
      cols: 90,
      rows: 20,
      cwd: null,
      command: "codex",
      project: { id: "ntb_1", name: "R" },
    });
  });

  it("only passes on its own sessions' output and exits", async () => {
    const fake = fakeBridge();
    const backend = new DesktopBackend(fake.bridge);
    const id = await backend.open({ cols: 80, rows: 24 });
    const data = vi.fn();
    const exit = vi.fn();
    backend.onData(data);
    backend.onExit(exit);
    fake.emitData(id, "hello");
    fake.emitData("other-window", "not ours");
    fake.emitExit("other-window", 1);
    fake.emitExit(id, 130);
    expect(data.mock.calls).toEqual([[id, "hello"]]);
    expect(exit.mock.calls).toEqual([[id, 130]]);
    // Ended: writes go nowhere.
    backend.write(id, "x");
    expect(fake.bridge.terminal.write).not.toHaveBeenCalled();
  });

  it("forwards write, resize and close", async () => {
    const fake = fakeBridge();
    const backend = new DesktopBackend(fake.bridge);
    const id = await backend.open({ cols: 80, rows: 24 });
    backend.write(id, "ls\r");
    backend.resize(id, 120, 40);
    backend.close(id);
    backend.close(id);
    expect(fake.bridge.terminal.write).toHaveBeenCalledWith(id, "ls\r");
    expect(fake.bridge.terminal.resize).toHaveBeenCalledWith(id, 120, 40);
    expect(fake.bridge.terminal.close).toHaveBeenCalledTimes(1);
  });

  it("reports a failed open", async () => {
    const fake = fakeBridge();
    fake.bridge.terminal.open.mockRejectedValueOnce(new Error("claude: command not found"));
    const backend = new DesktopBackend(fake.bridge);
    const errors = vi.fn();
    backend.onError(errors);
    await expect(backend.open({ cols: 80, rows: 24, command: "claude" })).rejects.toThrow("claude: command not found");
    expect(errors).toHaveBeenCalledWith("claude: command not found", undefined);
  });

  it("dispose closes its sessions and stops listening", async () => {
    const fake = fakeBridge();
    const backend = new DesktopBackend(fake.bridge);
    const a = await backend.open({ cols: 80, rows: 24 });
    const b = await backend.open({ cols: 80, rows: 24 });
    backend.dispose();
    expect(fake.bridge.terminal.close.mock.calls).toEqual([[a], [b]]);
    expect(fake.listeners()).toBe(0);
    await expect(backend.open({ cols: 80, rows: 24 })).rejects.toThrow(/closed/);
  });
});

describe("getDesktopBridge", () => {
  it("finds the bridge only when it has the contract's shape", () => {
    const fake = fakeBridge();
    expect(getDesktopBridge(undefined)).toBeNull();
    expect(getDesktopBridge({})).toBeNull();
    expect(getDesktopBridge({ octonoteDesktop: { version: "1" } })).toBeNull();
    expect(getDesktopBridge({ octonoteDesktop: { terminal: { open: () => {} } } })).toBeNull();
    expect(getDesktopBridge({ octonoteDesktop: fake.bridge })).toBe(fake.bridge);
  });
});

describe("OutputBuffer", () => {
  it("holds output until a view attaches, then passes it through", () => {
    const buf = new OutputBuffer();
    buf.push("s1", "prompt$ ");
    buf.push("s1", "more");
    const write = vi.fn();
    const detach = buf.attach("s1", write);
    expect(write).toHaveBeenCalledWith("prompt$ more");
    buf.push("s1", "live");
    expect(write).toHaveBeenLastCalledWith("live");
    detach();
    buf.push("s1", "held again");
    const write2 = vi.fn();
    buf.attach("s1", write2);
    expect(write2).toHaveBeenCalledWith("held again");
  });

  it("keeps only the newest output while nobody is watching", () => {
    const buf = new OutputBuffer();
    buf.push("s1", "old".repeat(50_000));
    buf.push("s1", "x".repeat(200_000));
    buf.push("s1", "new");
    const write = vi.fn();
    buf.attach("s1", write);
    const out = write.mock.calls[0][0] as string;
    expect(out.startsWith("old")).toBe(false);
    expect(out.endsWith("new")).toBe(true);
  });

  it("drop forgets a session", () => {
    const buf = new OutputBuffer();
    buf.push("s1", "x");
    buf.drop("s1");
    const write = vi.fn();
    buf.attach("s1", write);
    expect(write).not.toHaveBeenCalled();
  });
});
