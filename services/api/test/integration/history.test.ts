/**
 * Version history: content saves keep snapshots (at most one per item per
 * 5 minutes), a project version records every item of the project (folders
 * and stack pairs included), and restoring writes the old content back as a
 * normal save. Reads need view, saving and restoring need edit, and people
 * who can't see the project get 404.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { ITEM_REVISIONS_MAX, PROJECT_VERSIONS_MAX } from "@octonote/shared";
import { heading, newSlide, textElement } from "@octonote/slides/core";
import { StaleRevision } from "../../src/common/error/error-factory";
import { withRequestOrigin } from "../../src/common/request-origin";
import type { HistoryRepository } from "../../src/db/repository/history.repository";
import * as schema from "../../src/db/schema";
import { createHarness, statusOf, type Harness } from "./harness";

let h: Harness;
let alice: Awaited<ReturnType<Harness["signIn"]>>;
let bob: Awaited<ReturnType<Harness["signIn"]>>;
let carol: Awaited<ReturnType<Harness["signIn"]>>;

beforeEach(async () => {
  h = await createHarness();
  alice = await h.signIn("alice@example.com");
  bob = await h.signIn("bob@example.com");
  carol = await h.signIn("carol@example.com");
});

const doc = (text: string) => ({ blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text, styles: {} }] }] });
const canvasDoc = (n: number) => ({ version: 1, items: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, type: "shape", x: i * 10, y: 0, w: 10, h: 10 })) });
const deckDoc = (title: string) => ({ version: 2, slides: [newSlide({ elements: [textElement([heading(title, 1)], { x: 64, y: 48, w: 800, h: 120 })] })] });

const snapshotsOf = (itemId: string) =>
  h.db.select().from(schema.itemRevisions).where(eq(schema.itemRevisions.itemId, itemId)).orderBy(schema.itemRevisions.revision);
/** Moves an item's snapshot windows into the past, as if 6 minutes had gone by. */
const ageSnapshots = (itemId: string) =>
  h.db
    .update(schema.itemRevisions)
    .set({ windowStartedAt: new Date(Date.now() - 6 * 60 * 1000) })
    .where(eq(schema.itemRevisions.itemId, itemId));
const shareProject = (projectId: string, who: typeof bob, role: "viewer" | "editor") =>
  h.shares.add({ resourceKind: "project", resourceId: projectId, email: who.email, role }, alice);

describe("snapshots on save", () => {
  it("keeps one snapshot per 5 minutes, always the latest content", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Plan" }, alice.id);
    await h.pages.update(note.id, { document: doc("one"), contentMd: "one" }, alice.id);
    await h.pages.update(note.id, { document: doc("two"), contentMd: "two" }, alice.id);
    await h.pages.update(note.id, { title: "Renamed" }, alice.id); // not content: no snapshot
    let rows = await snapshotsOf(note.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ revision: 3, contentMd: "two", savedByUserId: alice.id, via: "web", itemKind: "page" });

    await ageSnapshots(note.id);
    await h.pages.update(note.id, { document: doc("three"), contentMd: "three" }, alice.id);
    rows = await snapshotsOf(note.id);
    expect(rows.map((r) => r.revision)).toEqual([3, 4]);
  });

  it("starts a new snapshot when someone else, or an agent, saves", async () => {
    const canvas = await h.canvases.create(alice.workspaceId, { title: "Board" }, alice.id);
    await h.canvases.update(canvas.id, { document: canvasDoc(1) } as never, alice.id);
    await withRequestOrigin({ via: "cli", agent: "claude-code", session: null }, () =>
      h.canvases.update(canvas.id, { document: canvasDoc(2) } as never, alice.id),
    );
    const rows = await snapshotsOf(canvas.id);
    expect(rows.map((r) => [r.revision, r.via, r.agent])).toEqual([
      [2, "web", null],
      [3, "cli", "claude-code"],
    ]);
    const list = await h.history.listRevisions("canvas", canvas.id, alice.id);
    expect(list.map((r) => r.revision)).toEqual([3, 2]);
    expect(list[0]).toMatchObject({ via: "cli", agent: "claude-code", savedBy: { id: alice.id, name: "alice" } });
  });

  it("people taking turns share the window: 10 interleaved saves make at most 2 snapshots", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Together" }, alice.id);
    await h.shares.add({ resourceKind: "page", resourceId: note.id, email: bob.email, role: "editor" }, alice);
    for (let i = 0; i < 10; i++) {
      const who = i % 2 ? bob : alice;
      await h.pages.update(note.id, { document: doc(`s${i}`), contentMd: `s${i}` }, who.id);
    }
    const rows = await snapshotsOf(note.id);
    expect(rows.length).toBeLessThanOrEqual(2);
    // The newest is still the current content, credited to whoever saved last.
    expect(rows.at(-1)).toMatchObject({ revision: 11, contentMd: "s9", savedByUserId: bob.id });
  });

  it("a save racing a version never writes over the snapshot the version keeps", async () => {
    const p = await h.projects.create(alice.workspaceId, { name: "P" }, alice.id);
    const note = await h.pages.create(alice.workspaceId, { title: "Raced", projectId: p.id }, alice.id);
    await h.pages.update(note.id, { document: doc("kept"), contentMd: "kept" }, alice.id);
    const repo = (h.snapshots as unknown as { repo: HistoryRepository }).repo;
    // The autosave read the newest snapshot before the version kept it.
    const stale = await repo.latestRevision(note.id);
    const version = await h.history.saveVersion(p.id, "v1", alice.id);
    const spy = vi.spyOn(repo, "latestRevision").mockResolvedValueOnce(stale);
    await h.pages.update(note.id, { document: doc("after"), contentMd: "after" }, alice.id);
    spy.mockRestore();

    const rows = await snapshotsOf(note.id);
    expect(rows.map((r) => [r.revision, r.contentMd, r.kept])).toEqual([
      [2, "kept", true],
      [3, "after", false],
    ]);
    const result = await h.history.restore(version.id, undefined, alice.id);
    expect(result.restored.map((r) => r.id)).toEqual([note.id]);
    expect((await h.pages.getOne(note.id, alice.id)).page.contentMd).toBe("kept");
  });

  it("an older save landing after a newer one never takes the newest snapshot's place", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Order" }, alice.id);
    const item = { id: note.id, workspaceId: alice.workspaceId };
    const by = { userId: alice.id, via: "web", agent: null };
    await h.snapshots.record("page", { ...item, revision: 2, document: doc("2"), contentMd: "2" }, by);
    await h.snapshots.record("page", { ...item, revision: 4, document: doc("4"), contentMd: "4" }, by);
    await h.snapshots.record("page", { ...item, revision: 3, document: doc("3"), contentMd: "3" }, by);
    const rows = await snapshotsOf(note.id);
    expect(rows.at(-1)).toMatchObject({ revision: 4, contentMd: "4" });
  });

  it("snapshots deck saves and reads any kept revision back", async () => {
    const deck = await h.decks.create(alice.workspaceId, { title: "Talk" }, alice.id);
    await h.decks.update(deck.id, { document: deckDoc("First") }, alice.id);
    await ageSnapshots(deck.id);
    await h.decks.update(deck.id, { document: deckDoc("Second") }, alice.id);
    const old = await h.history.getRevision("deck", deck.id, 2, alice.id);
    expect(JSON.stringify(old.document)).toContain("First");
    const now = await h.history.getRevision("deck", deck.id, 3, alice.id);
    expect(JSON.stringify(now.document)).toContain("Second");
    expect(await statusOf(h.history.getRevision("deck", deck.id, 99, alice.id))).toBe(404);
  });

  it("lists the current revision even before anything was snapshotted", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Fresh" }, alice.id);
    const list = await h.history.listRevisions("page", note.id, alice.id);
    expect(list).toEqual([expect.objectContaining({ revision: 1, savedBy: null })]);
    expect(await h.history.getRevision("page", note.id, 1, alice.id)).toEqual({ revision: 1, document: {}, contentMd: "" });
  });

  it(`keeps at most ${ITEM_REVISIONS_MAX} per item, never one a version uses`, async () => {
    const p = await h.projects.create(alice.workspaceId, { name: "P" }, alice.id);
    const note = await h.pages.create(alice.workspaceId, { title: "Busy", projectId: p.id }, alice.id);
    await h.pages.update(note.id, { document: doc("v2"), contentMd: "v2" }, alice.id);
    await h.history.saveVersion(p.id, "First draft", alice.id);
    const item = { id: note.id, workspaceId: alice.workspaceId, document: doc("x"), contentMd: "x" };
    // Each save in a window of its own, so each is its own snapshot.
    for (let i = 0; i < ITEM_REVISIONS_MAX + 10; i++) {
      await ageSnapshots(note.id);
      await h.snapshots.record("page", { ...item, revision: 3 + i }, { userId: alice.id, via: "web", agent: null });
    }
    const rows = await snapshotsOf(note.id);
    expect(rows).toHaveLength(ITEM_REVISIONS_MAX + 1);
    expect(rows[0]!.revision).toBe(2); // the version's
    expect(rows[1]!.revision).toBe(13);
    expect(rows.at(-1)!.revision).toBe(ITEM_REVISIONS_MAX + 12);
  });
});

describe("project versions", () => {
  async function fullProject() {
    const p = await h.projects.create(alice.workspaceId, { name: "Course" }, alice.id);
    const f = await h.folders.create(p.id, { name: "Week 1", parentId: null }, alice.id);
    const note = await h.pages.create(alice.workspaceId, { title: "Intro", projectId: p.id }, alice.id);
    const inFolder = await h.pages.create(alice.workspaceId, { title: "Lecture", folderId: f.id }, alice.id);
    const canvas = await h.canvases.create(alice.workspaceId, { title: "Board", projectId: p.id }, alice.id);
    const deck = await h.decks.create(alice.workspaceId, { title: "Slides", folderId: f.id }, alice.id);
    const stack = await h.stacks.create(alice.workspaceId, { name: "Lab", projectId: p.id }, alice.id);
    const gone = await h.pages.create(alice.workspaceId, { title: "Gone", projectId: p.id }, alice.id);
    await h.pages.softDelete(gone.id, alice.id);
    const elsewhere = await h.pages.create(alice.workspaceId, { title: "Not in it" }, alice.id);
    return { p, f, note, inFolder, canvas, deck, stack, gone, elsewhere };
  }

  it("captures every item, folders and stack pairs included, but not deleted ones", async () => {
    const x = await fullProject();
    await h.pages.update(x.note.id, { document: doc("hello"), contentMd: "hello" }, alice.id);
    const version = await withRequestOrigin({ via: "cli", agent: "codex", session: null }, () =>
      h.history.saveVersion(x.p.id, "Before the rewrite", alice.id),
    );
    expect(version).toMatchObject({ projectId: x.p.id, message: "Before the rewrite", createdBy: { id: alice.id, name: "alice" }, via: "cli", agent: "codex" });
    expect(version.id).toMatch(/^ver_/);
    const byId = new Map(version.items.map((i) => [i.id, i]));
    expect([...byId.keys()].sort()).toEqual(
      [x.note.id, x.inFolder.id, x.canvas.id, x.deck.id, x.stack.noteId, x.stack.canvasId].sort(),
    );
    expect(byId.get(x.note.id)).toMatchObject({ kind: "page", title: "Intro", revision: 2, stackId: null });
    expect(byId.get(x.deck.id)).toMatchObject({ kind: "deck", revision: 1 });
    expect(byId.get(x.stack.canvasId)).toMatchObject({ kind: "canvas", stackId: x.stack.stack.id });
    // Every item has a kept snapshot now, even ones never saved.
    for (const id of byId.keys()) expect((await snapshotsOf(id)).every((r) => r.kept)).toBe(true);

    const list = await h.history.listVersions(x.p.id, alice.id);
    expect(list.map((v) => v.id)).toEqual([version.id]);
  });

  it("restores content as a normal save: revision goes up and open editors hear of it", async () => {
    const x = await fullProject();
    await h.pages.update(x.note.id, { document: doc("good"), contentMd: "good" }, alice.id);
    await h.canvases.update(x.stack.canvasId, { document: canvasDoc(3) } as never, alice.id);
    const version = await h.history.saveVersion(x.p.id, "Good state", alice.id);

    // Later edits, by an agent, in the same 5 minutes.
    await h.pages.update(x.note.id, { document: doc("broken"), contentMd: "broken" }, alice.id);
    await h.canvases.update(x.stack.canvasId, { document: canvasDoc(0) } as never, alice.id);

    const events: { id: string }[] = [];
    h.live.subscribe((e) => events.push(e));
    const result = await h.history.restore(version.id, undefined, alice.id);
    expect(result.restored.map((r) => r.id).sort()).toEqual([x.note.id, x.stack.canvasId].sort());
    expect(result.restored.find((r) => r.id === x.note.id)).toEqual({ kind: "page", id: x.note.id, revision: 4 });

    const note = await h.pages.getOne(x.note.id, alice.id);
    expect(note.page.contentMd).toBe("good");
    expect(note.page.revision).toBe(4);
    const canvas = await h.canvases.getOne(x.stack.canvasId, alice.id);
    expect((canvas.canvas.document as { items: unknown[] }).items).toHaveLength(3);
    expect(events.map((e) => e.id)).toEqual(expect.arrayContaining([x.note.id, x.stack.canvasId]));

    // What it replaced was kept, so the restore can be undone.
    expect((await snapshotsOf(x.note.id)).map((r) => r.revision)).toEqual([2, 3, 4]);
    expect((await h.history.getRevision("page", x.note.id, 3, alice.id)).contentMd).toBe("broken");
  });

  it("restores only the items asked for, and refuses ids not in the version", async () => {
    const x = await fullProject();
    await h.pages.update(x.note.id, { document: doc("a"), contentMd: "a" }, alice.id);
    await h.pages.update(x.inFolder.id, { document: doc("b"), contentMd: "b" }, alice.id);
    const version = await h.history.saveVersion(x.p.id, "v1", alice.id);
    await h.pages.update(x.note.id, { document: doc("a2"), contentMd: "a2" }, alice.id);
    await h.pages.update(x.inFolder.id, { document: doc("b2"), contentMd: "b2" }, alice.id);

    const result = await h.history.restore(version.id, [x.inFolder.id], alice.id);
    expect(result.restored.map((r) => r.id)).toEqual([x.inFolder.id]);
    expect((await h.pages.getOne(x.note.id, alice.id)).page.contentMd).toBe("a2");
    expect((await h.pages.getOne(x.inFolder.id, alice.id)).page.contentMd).toBe("b");
    expect(await statusOf(h.history.restore(version.id, [x.elsewhere.id], alice.id))).toBe(400);
  });

  it("skips items deleted since the version", async () => {
    const x = await fullProject();
    await h.pages.update(x.note.id, { document: doc("a"), contentMd: "a" }, alice.id);
    const version = await h.history.saveVersion(x.p.id, "v1", alice.id);
    await h.pages.update(x.note.id, { document: doc("a2"), contentMd: "a2" }, alice.id);
    await h.pages.softDelete(x.note.id, alice.id);
    expect(await h.history.restore(version.id, undefined, alice.id)).toEqual({ restored: [], skipped: [] });
  });

  it("viewers can list and read but not save or restore; outsiders get 404", async () => {
    const x = await fullProject();
    await h.pages.update(x.note.id, { document: doc("a"), contentMd: "a" }, alice.id);
    const version = await h.history.saveVersion(x.p.id, "v1", alice.id);
    await h.pages.update(x.note.id, { document: doc("a2"), contentMd: "a2" }, alice.id);
    await shareProject(x.p.id, bob, "viewer");

    expect(await h.history.listVersions(x.p.id, bob.id)).toHaveLength(1);
    expect((await h.history.listRevisions("page", x.note.id, bob.id)).length).toBeGreaterThan(0);
    expect((await h.history.getRevision("page", x.note.id, 2, bob.id)).contentMd).toBe("a");
    expect(await statusOf(h.history.saveVersion(x.p.id, "mine", bob.id))).toBe(403);
    expect(await statusOf(h.history.restore(version.id, undefined, bob.id))).toBe(403);

    expect(await statusOf(h.history.listVersions(x.p.id, carol.id))).toBe(404);
    expect(await statusOf(h.history.listRevisions("page", x.note.id, carol.id))).toBe(404);
    expect(await statusOf(h.history.getRevision("page", x.note.id, 2, carol.id))).toBe(404);
    expect(await statusOf(h.history.saveVersion(x.p.id, "x", carol.id))).toBe(404);
    expect(await statusOf(h.history.restore(version.id, undefined, carol.id))).toBe(404);
    expect((await h.pages.getOne(x.note.id, alice.id)).page.contentMd).toBe("a2");
  });

  it("editors of the project can save versions and restore", async () => {
    const x = await fullProject();
    await shareProject(x.p.id, bob, "editor");
    await h.pages.update(x.note.id, { document: doc("bob's"), contentMd: "bob's" }, bob.id);
    const version = await h.history.saveVersion(x.p.id, "Bob's checkpoint", bob.id);
    expect(version.createdBy).toEqual({ id: bob.id, name: "bob" });
    await h.pages.update(x.note.id, { document: doc("later"), contentMd: "later" }, alice.id);
    const result = await h.history.restore(version.id, undefined, bob.id);
    expect(result.restored.map((r) => r.id)).toEqual([x.note.id]);
  });

  it("a deleted item's revisions are gone from reach", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Temp" }, alice.id);
    await h.pages.update(note.id, { document: doc("a"), contentMd: "a" }, alice.id);
    await h.pages.softDelete(note.id, alice.id);
    expect(await statusOf(h.history.listRevisions("page", note.id, alice.id))).toBe(404);
  });

  it("a version of an unknown id is 404", async () => {
    expect(await statusOf(h.history.restore("ver_00000000-0000-4000-8000-000000000000", undefined, alice.id))).toBe(404);
  });
});

describe("restoring one revision", () => {
  it("writes it back as a new save and keeps what it replaced, even inside the window", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Draft" }, alice.id);
    await h.pages.update(note.id, { document: doc("first"), contentMd: "first" }, alice.id);
    await ageSnapshots(note.id);
    await h.pages.update(note.id, { document: doc("second"), contentMd: "second" }, alice.id);
    await h.pages.update(note.id, { document: doc("third"), contentMd: "third" }, alice.id); // shares the window

    expect(await statusOf(h.history.restoreRevision("page", note.id, 2, 3, alice.id))).toBe(409);
    const result = await h.history.restoreRevision("page", note.id, 2, 4, alice.id);
    expect(result).toEqual({ revision: 5 });
    expect((await h.pages.getOne(note.id, alice.id)).page.contentMd).toBe("first");
    // The content it replaced is still there, so the restore can be undone.
    expect((await h.history.getRevision("page", note.id, 4, alice.id)).contentMd).toBe("third");
    expect((await snapshotsOf(note.id)).map((r) => r.revision)).toEqual([2, 4, 5]);

    expect(await statusOf(h.history.restoreRevision("page", note.id, 99, 5, alice.id))).toBe(404);
  });

  it("needs edit: viewers get 403, outsiders 404", async () => {
    const canvas = await h.canvases.create(alice.workspaceId, { title: "Board" }, alice.id);
    await h.canvases.update(canvas.id, { document: canvasDoc(1) } as never, alice.id);
    await ageSnapshots(canvas.id);
    await h.canvases.update(canvas.id, { document: canvasDoc(2) } as never, alice.id);
    await h.shares.add({ resourceKind: "canvas", resourceId: canvas.id, email: bob.email, role: "viewer" }, alice);
    expect(await statusOf(h.history.restoreRevision("canvas", canvas.id, 2, 3, bob.id))).toBe(403);
    expect(await statusOf(h.history.restoreRevision("canvas", canvas.id, 2, 3, carol.id))).toBe(404);
  });
});

describe("old content and link access", () => {
  it("anyone-with-the-link viewers can list revisions but not read old content", async () => {
    const note = await h.pages.create(alice.workspaceId, { title: "Shared" }, alice.id);
    await h.pages.update(note.id, { document: doc("my secret"), contentMd: "my secret" }, alice.id);
    await ageSnapshots(note.id);
    await h.pages.update(note.id, { document: doc("clean"), contentMd: "clean" }, alice.id);
    await h.settings.setGeneralAccess("page", note.id, { linkAccess: "anyone_with_link", linkRole: "viewer" }, alice.id);

    expect((await h.history.listRevisions("page", note.id, carol.id)).map((r) => r.revision)).toEqual([3, 2]);
    expect((await h.history.getRevision("page", note.id, 3, carol.id)).contentMd).toBe("clean");
    expect(await statusOf(h.history.getRevision("page", note.id, 2, carol.id))).toBe(403);

    // Invited viewers and link editors can.
    await h.shares.add({ resourceKind: "page", resourceId: note.id, email: bob.email, role: "viewer" }, alice);
    expect((await h.history.getRevision("page", note.id, 2, bob.id)).contentMd).toBe("my secret");
    await h.settings.setGeneralAccess("page", note.id, { linkAccess: "anyone_with_link", linkRole: "editor" }, alice.id);
    expect((await h.history.getRevision("page", note.id, 2, carol.id)).contentMd).toBe("my secret");
  });
});

describe("restoring a version when some items fail", () => {
  it("restores the rest and reports what it skipped", async () => {
    const p = await h.projects.create(alice.workspaceId, { name: "P" }, alice.id);
    const a = await h.pages.create(alice.workspaceId, { title: "A", projectId: p.id }, alice.id);
    const b = await h.pages.create(alice.workspaceId, { title: "B", projectId: p.id }, alice.id);
    await h.pages.update(a.id, { document: doc("a1"), contentMd: "a1" }, alice.id);
    await h.pages.update(b.id, { document: doc("b1"), contentMd: "b1" }, alice.id);
    const version = await h.history.saveVersion(p.id, "v1", alice.id);
    await h.pages.update(a.id, { document: doc("a2"), contentMd: "a2" }, alice.id);
    await h.pages.update(b.id, { document: doc("b2"), contentMd: "b2" }, alice.id);

    // Every save of A loses to someone else's (409), even the retry.
    const update = h.pages.update.bind(h.pages);
    const spy = vi.spyOn(h.pages, "update").mockImplementation(async (id, patch, actor) => {
      if (id === a.id) throw StaleRevision("note", 99);
      return update(id, patch, actor);
    });
    const result = await h.history.restore(version.id, undefined, alice.id);
    spy.mockRestore();

    expect(result.restored.map((r) => r.id)).toEqual([b.id]);
    expect(result.skipped).toEqual([{ kind: "page", id: a.id, reason: expect.stringContaining("changed") }]);
    expect((await h.pages.getOne(b.id, alice.id)).page.contentMd).toBe("b1");
    expect((await h.pages.getOne(a.id, alice.id)).page.contentMd).toBe("a2");
  });
});

describe("limits", () => {
  it(`keeps at most ${PROJECT_VERSIONS_MAX} versions per project`, async () => {
    const p = await h.projects.create(alice.workspaceId, { name: "P" }, alice.id);
    const note = await h.pages.create(alice.workspaceId, { title: "N", projectId: p.id }, alice.id);
    await h.pages.update(note.id, { document: doc("old"), contentMd: "old" }, alice.id);
    const oldest = await h.history.saveVersion(p.id, "oldest", alice.id);
    await h.db
      .update(schema.projectVersions)
      .set({ createdAt: new Date(Date.now() - 120_000) })
      .where(eq(schema.projectVersions.id, oldest.id));
    // Fill up with versions made since (no creator, so they don't count against the hourly limit).
    await h.db.insert(schema.projectVersions).values(
      Array.from({ length: PROJECT_VERSIONS_MAX - 1 }, (_, i) => ({
        projectId: p.id,
        workspaceId: alice.workspaceId,
        message: `filler ${i}`,
        createdAt: new Date(Date.now() - 60_000 + i),
      })),
    );
    await ageSnapshots(note.id);
    await h.pages.update(note.id, { document: doc("new"), contentMd: "new" }, alice.id);
    await h.history.saveVersion(p.id, "newest", alice.id);

    const versions = await h.db.select().from(schema.projectVersions).where(eq(schema.projectVersions.projectId, p.id));
    expect(versions).toHaveLength(PROJECT_VERSIONS_MAX);
    expect(versions.some((v) => v.id === oldest.id)).toBe(false);
    expect(await statusOf(h.history.restore(oldest.id, undefined, alice.id))).toBe(404);
  });

  it("limits how many versions one person saves an hour", async () => {
    const p = await h.projects.create(alice.workspaceId, { name: "P" }, alice.id);
    await h.db.insert(schema.projectVersions).values(
      Array.from({ length: 30 }, (_, i) => ({ projectId: p.id, workspaceId: alice.workspaceId, message: `v${i}`, createdByUserId: alice.id })),
    );
    expect(await statusOf(h.history.saveVersion(p.id, "one more", alice.id))).toBe(429);
  });
});
