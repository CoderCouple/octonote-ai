import { ApiError } from "@octonote/api-client";
import { STALE_REVISION, type LiveOrigin } from "@octonote/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  agentChangesStore as store,
  agentLabel,
  ChangedSinceError,
  foldChange,
  groupChanges,
  isAgentOrigin,
  type AgentChange,
} from "./agent-changes-store";
import { countCanvasChanges, countNoteChanges, describeCounts } from "./diff";
import { restoreChange } from "./restore";

const origin = (o: Partial<LiveOrigin> = {}): LiveOrigin => ({
  userId: "usr_1",
  name: "Sunil",
  via: "cli",
  agent: "claude-code",
  session: null,
  ...o,
});
const para = (id: string, text: string) => ({ id, type: "paragraph", content: [{ type: "text", text }], children: [] });
const note = (...blocks: unknown[]) => ({ document: { blocks } });
const rect = (id: string, x = 0) => ({ id, type: "rect", x, y: 0 });

afterEach(() => store.reset());

describe("diff counting", () => {
  it("counts note blocks added, removed and edited by id", () => {
    const before = { blocks: [para("a", "one"), para("b", "two"), para("c", "three")] };
    const after = { blocks: [para("a", "one"), para("b", "TWO"), para("d", "four"), para("e", "five")] };
    expect(countNoteChanges(before, after)).toEqual({ added: 2, removed: 1, changed: 1 });
  });

  it("ignores key order and BlockNote's empty trailing paragraph", () => {
    const before = [{ type: "paragraph", id: "a", content: [{ text: "x", type: "text" }], children: [] }];
    const after = [para("a", "x"), { id: "z", type: "paragraph", content: [], children: [] }];
    expect(countNoteChanges(before, after)).toEqual({ added: 0, removed: 0, changed: 0 });
  });

  it("compares blocks without ids by content", () => {
    const old = { type: "paragraph", content: [{ type: "text", text: "same" }] };
    const gone = { type: "paragraph", content: [{ type: "text", text: "gone" }] };
    const added = { type: "heading", content: [{ type: "text", text: "new" }] };
    expect(countNoteChanges({ blocks: [old, gone] }, { blocks: [old, added] })).toEqual({ added: 1, removed: 1, changed: 0 });
  });

  it("counts canvas items", () => {
    const before = { version: 1, items: [rect("r1"), rect("r2")] };
    const after = { version: 1, items: [rect("r1", 40), rect("r3"), rect("r4")] };
    expect(countCanvasChanges(before, after)).toEqual({ added: 2, removed: 1, changed: 1 });
    expect(countCanvasChanges(null, { version: 1, items: [rect("r1")] })).toEqual({ added: 1, removed: 0, changed: 0 });
  });

  it("describes counts in words", () => {
    expect(describeCounts({ added: 2, removed: 1, changed: 0 }, "block")).toBe("2 blocks added · 1 removed");
    expect(describeCounts({ added: 0, removed: 0, changed: 1 }, "item")).toBe("1 item edited");
    expect(describeCounts({ added: 0, removed: 0, changed: 0 }, "item")).toBe("No visible changes");
  });
});

describe("agent origins", () => {
  it("treats the CLI, assistant apps and named agents as agents, the web app as a person", () => {
    expect(isAgentOrigin(origin())).toBe(true);
    expect(isAgentOrigin(origin({ via: "mcp", agent: null }))).toBe(true);
    expect(isAgentOrigin(origin({ via: "web", agent: "codex" }))).toBe(true);
    expect(isAgentOrigin(origin({ via: "web", agent: null }))).toBe(false);
    expect(isAgentOrigin(origin({ via: "mobile", agent: null }))).toBe(false);
  });

  it("labels agents for the person they work for", () => {
    expect(agentLabel(origin())).toBe("Claude Code for Sunil");
    expect(agentLabel(origin({ via: "mcp", agent: null, name: "Payal" }))).toBe("An assistant app for Payal");
    expect(agentLabel(origin({ agent: null, name: null }))).toBe("The CLI");
  });
});

describe("grouping", () => {
  const at = (s: number) => new Date(Date.UTC(2026, 11, 30, 10, 0, s)).toISOString();

  it("folds repeat changes to one item, keeping the first before", () => {
    let pending = foldChange(new Map(), {
      id: "pag_1", kind: "page", origin: origin(), before: note(para("a", "one")), after: note(para("a", "one"), para("b", "two")), revision: 2, at: at(1),
    });
    pending = foldChange(pending, {
      id: "pag_1", kind: "page", origin: origin(), before: note(para("a", "one"), para("b", "two")), after: note(para("b", "two"), para("c", "3"), para("d", "4")), revision: 3, at: at(2),
    });
    const change = pending.get("pag_1")!;
    expect(change.times).toBe(2);
    expect(change.revision).toBe(3);
    expect(change.before).toEqual(note(para("a", "one")));
    expect(change.counts).toEqual({ added: 3, removed: 1, changed: 0 });
  });

  it("groups by agent and person, newest first", () => {
    let pending: ReadonlyMap<string, AgentChange> = new Map();
    pending = foldChange(pending, { id: "pag_1", kind: "page", origin: origin(), before: note(), after: note(para("a", "x")), revision: 2, at: at(1) });
    pending = foldChange(pending, { id: "cnv_1", kind: "canvas", origin: origin({ agent: "codex" }), before: { document: { version: 1, items: [] } }, after: { document: { version: 1, items: [rect("r")] } }, revision: 5, at: at(2) });
    pending = foldChange(pending, { id: "pag_2", kind: "page", origin: origin(), before: note(), after: note(para("b", "y")), revision: 2, at: at(3) });
    pending = foldChange(pending, { id: "pag_3", kind: "page", origin: origin({ userId: "usr_2", name: "Payal" }), before: note(), after: note(), revision: 4, at: at(0) });

    const groups = groupChanges(pending.values());
    expect(groups.map((g) => agentLabel(g.origin))).toEqual(["Claude Code for Sunil", "Codex for Sunil", "Claude Code for Payal"]);
    expect(groups[0]!.changes.map((c) => c.id)).toEqual(["pag_2", "pag_1"]);
    expect(groups[1]!.changes[0]!.counts).toEqual({ added: 1, removed: 0, changed: 0 });
  });
});

describe("store", () => {
  const report = (o: LiveOrigin, id = "pag_1") =>
    store.reportRemoteApply({ id, kind: "page", origin: o, before: note(), after: note(para("a", "x")), revision: 2 });

  it("tells editors to skip their toast only for agent changes while a card is shown", () => {
    expect(report(origin())).toBe(false);
    const hide = store.showCard();
    expect(report(origin())).toBe(true);
    expect(report(origin({ via: "web", agent: null }), "pag_2")).toBe(false);
    hide();
    expect(report(origin())).toBe(false);
  });

  it("drops a pending change once a person changes the item again", () => {
    report(origin());
    expect(store.getPending().size).toBe(1);
    report(origin({ via: "web", agent: null }));
    expect(store.getPending().size).toBe(0);
  });

  it("keeps both (dismiss) and keeps all for a group", () => {
    report(origin(), "pag_1");
    report(origin(), "pag_2");
    report(origin({ agent: "codex" }), "pag_3");
    store.dismiss("pag_1");
    expect([...store.getPending().keys()]).toEqual(["pag_2", "pag_3"]);
    store.dismissGroup("usr_1|codex");
    expect([...store.getPending().keys()]).toEqual(["pag_2"]);
  });

  it("forgets an item's snapshot when its editor closes", () => {
    const closed = vi.fn();
    store.onEditorClosed(closed);
    store.setSnapshot("pag_1", { document: {}, revision: 3 });
    const off = store.registerRestorer("pag_1", () => undefined);
    off();
    expect(store.snapshot("pag_1")).toBeUndefined();
    expect(closed).toHaveBeenCalledWith("pag_1");
  });
});

describe("reports arriving late or twice", () => {
  const at = (s: number) => new Date(Date.UTC(2026, 11, 30, 10, 0, s)).toISOString();
  const base = { id: "pag_1", kind: "page" as const, origin: origin() };

  it("ignores an older revision arriving after a newer one", () => {
    const first = foldChange(new Map(), { ...base, before: note(para("a", "1")), after: note(para("a", "3")), revision: 3, at: at(2) });
    const late = foldChange(first, { ...base, before: null, after: note(para("a", "2")), revision: 2, at: at(1) });
    expect(late).toBe(first);
  });

  it("takes a real before over a missing one, without counting the same save twice", () => {
    // Listed during a conflict (no before), then reported again on "Load theirs".
    let pending = foldChange(new Map(), { ...base, before: null, after: note(para("a", "x")), revision: 4, at: at(1) });
    pending = foldChange(pending, { ...base, before: note(), after: note(para("a", "x")), revision: 4, at: at(1) });
    const change = pending.get("pag_1")!;
    expect(change.before).toEqual(note());
    expect(change.times).toBe(1);
    expect(change.counts).toEqual({ added: 1, removed: 0, changed: 0 });
  });

  it("keeps the store's snapshot on the newest revision", () => {
    store.reportRemoteApply({ ...base, before: null, after: note(para("a", "new")), revision: 5 });
    store.reportRemoteApply({ ...base, before: null, after: note(para("a", "old")), revision: 4 });
    expect(store.snapshot("pag_1")?.revision).toBe(5);
    expect(store.getPending().get("pag_1")?.revision).toBe(5);
  });
});

describe("edits made in this tab", () => {
  const base = { id: "pag_1", kind: "page" as const, origin: origin() };

  it("stops offering Undo once this tab saved the item", () => {
    store.reportRemoteApply({ ...base, before: note(), after: note(para("a", "agent")), revision: 2 });
    store.markLocalEdit("pag_1");
    const change = store.getPending().get("pag_1")!;
    expect(change.editedSince).toBe(true);
    expect(change.before).toEqual(note()); // still listed, with what the agent did
  });

  it("starts a fresh entry, including the person's edits, when the agent changes it again", () => {
    store.reportRemoteApply({ ...base, before: note(), after: note(para("a", "agent")), revision: 2 });
    store.markLocalEdit("pag_1");
    const mine = note(para("a", "agent"), para("b", "mine"));
    store.reportRemoteApply({ ...base, before: mine, after: note(para("c", "agent again")), revision: 4 });
    const change = store.getPending().get("pag_1")!;
    expect(change.editedSince).toBe(false);
    expect(change.before).toEqual(mine);
    expect(change.times).toBe(1);
  });

  it("does nothing for items with no pending change", () => {
    const fn = vi.fn();
    store.subscribe(fn);
    store.markLocalEdit("pag_9");
    expect(fn).not.toHaveBeenCalled();
  });

  it("keep all and close drops everything", () => {
    store.reportRemoteApply({ ...base, before: note(), after: note(), revision: 2 });
    store.reportRemoteApply({ ...base, id: "pag_2", before: note(), after: note(), revision: 2 });
    store.dismissAll();
    expect(store.getPending().size).toBe(0);
  });
});

describe("restoreChange", () => {
  const change = (): AgentChange =>
    foldChange(new Map(), { id: "pag_1", kind: "page", origin: origin(), before: note(para("a", "old")), after: note(), revision: 7, at: "t" }).get("pag_1")!;

  it("hands the before content to an open editor", async () => {
    const restorer = vi.fn();
    const save = vi.fn();
    await expect(restoreChange(change(), { restorer, save, latestRevision: vi.fn() })).resolves.toBeNull();
    expect(restorer).toHaveBeenCalledWith(note(para("a", "old")));
    expect(save).not.toHaveBeenCalled();
  });

  it("doesn't save over a newer revision: it asks, then saves on the one confirmed", async () => {
    const save = vi
      .fn()
      .mockRejectedValueOnce(new ApiError("stale", 409, "Conflict", STALE_REVISION, { revision: 9 }))
      .mockResolvedValueOnce({ revision: 10 });
    const latestRevision = vi.fn().mockResolvedValue(9);
    const err = await restoreChange(change(), { save, latestRevision }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ChangedSinceError);
    expect((err as ChangedSinceError).revision).toBe(9);
    expect(save).toHaveBeenCalledTimes(1);
    await expect(restoreChange(change(), { save, latestRevision }, 9)).resolves.toBe(10);
    expect(save.mock.calls.map((c) => c[2])).toEqual([7, 9]);
  });

  it("refuses once the person edited the item here", async () => {
    const save = vi.fn();
    const restorer = vi.fn();
    const edited = { ...change(), editedSince: true };
    await expect(restoreChange(edited, { restorer, save, latestRevision: vi.fn() })).rejects.toBeInstanceOf(ChangedSinceError);
    expect(restorer).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("passes other errors through", async () => {
    const save = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(restoreChange(change(), { save, latestRevision: vi.fn() })).rejects.toThrow("offline");
  });
});
