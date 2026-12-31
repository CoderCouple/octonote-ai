/**
 * Version history: content saves keep snapshots (at most one per item per
 * 5 minutes), a project version records every item of the project (folders
 * and stack pairs included), and restoring writes the old content back as a
 * normal save. Reads need view, saving and restoring need edit, and people
 * who can't see the project get 404.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ITEM_REVISIONS_MAX } from "@octonote/shared";
import { heading, newSlide, textElement } from "@octonote/slides/core";
import { withRequestOrigin } from "../../src/common/request-origin";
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
    // Alternating sources never share a window, so each is its own snapshot.
    for (let i = 0; i < ITEM_REVISIONS_MAX + 10; i++) {
      await h.snapshots.record("page", { ...item, revision: 3 + i }, { userId: alice.id, via: i % 2 ? "cli" : "web", agent: null });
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
    expect(await h.history.restore(version.id, undefined, alice.id)).toEqual({ restored: [] });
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
