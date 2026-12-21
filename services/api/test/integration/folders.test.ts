/**
 * Folders inside projects: they organise one project's items and nest up to
 * 10 levels, but are never a sharing boundary. Access to everything in a
 * folder is the project's, so these tests check both the tree rules and that
 * nothing about access changes when items move between folders.
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { buildFolderTree, folderPath, generateId, MAX_FOLDER_DEPTH, MAX_FOLDERS_PER_PROJECT } from "@octonote/shared";
import * as schema from "../../src/db/schema";
import { WorkspaceMembersRepository } from "../../src/db/repository/workspace-members.repository";
import { ComposeAiService } from "../../src/service/compose-ai.service";
import { ExtensionItemsService } from "../../src/service/extension-items.service";
import { McpToolsService } from "../../src/service/mcp-tools.service";
import { StudioService } from "../../src/service/studio.service";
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

const project = (name = "Course", who = alice) => h.projects.create(who.workspaceId, { name }, who.id);
const folder = (projectId: string, name: string, parentId: string | null = null, who = alice) =>
  h.folders.create(projectId, { name, parentId }, who.id);
const shareProject = (projectId: string, who: typeof bob, role: "viewer" | "editor") =>
  h.shares.add({ resourceKind: "project", resourceId: projectId, email: who.email, role }, alice);
const pageRow = async (id: string) => (await h.db.select().from(schema.pages).where(eq(schema.pages.id, id)))[0]!;

/** Studio, wired as in studio.test.ts (its AI is never called here). */
function studioService() {
  const tools = new McpToolsService(new WorkspaceMembersRepository(h.db), h.pages, h.canvases, h.stacks, h.projects, h.noteMarkdown, h.canvasDiagrams, h.settings, h.shares, h.figures);
  return new StudioService(h.db, tools, new ComposeAiService(), new ExtensionItemsService(tools, h.projects, h.noteMarkdown, h.canvases, h.stacks), h.planLimits, h.placement);
}

/** A chain of `levels` nested folders; returns them top first. */
async function chain(projectId: string, levels: number) {
  const out: { id: string }[] = [];
  for (let i = 0; i < levels; i++) out.push(await folder(projectId, `L${i + 1}`, out[i - 1]?.id ?? null));
  return out;
}

/** A studio item made straight in the table (Studio's AI isn't needed here). */
async function studioItem(who: typeof alice, projectId: string | null, folderId: string | null, published = false) {
  const [row] = await h.db
    .insert(schema.studioItems)
    .values({
      workspaceId: who.workspaceId,
      userId: who.id,
      projectId,
      folderId,
      title: "Quiz",
      kind: "quiz",
      status: "succeeded",
      sourceType: "text",
      sourceLabel: "Pasted text",
      sourceText: "Some text",
      publishedAt: published ? new Date() : null,
    })
    .returning();
  return row!;
}

describe("making and arranging folders", () => {
  it("creates, nests, renames and reorders them", async () => {
    const p = await project();
    const a = await folder(p.id, "Week 1");
    const b = await folder(p.id, "Week 2");
    const inner = await folder(p.id, "Readings", a.id);
    expect(a).toMatchObject({ projectId: p.id, parentId: null, workspaceId: alice.workspaceId, position: 0 });
    expect(b.position).toBe(1);
    expect(inner).toMatchObject({ parentId: a.id, position: 0 });

    const renamed = await h.folders.rename(a.id, { name: "  Week one " }, alice.id);
    expect(renamed.name).toBe("Week one");

    const reordered = await h.folders.reorder(p.id, { ids: [b.id, a.id] }, alice.id);
    const top = reordered.filter((f) => !f.parentId).sort((x, y) => x.position - y.position);
    expect(top.map((f) => f.id)).toEqual([b.id, a.id]);

    const tree = buildFolderTree(await h.folders.list(p.id, alice.id));
    expect(tree.map((n) => n.folder.name)).toEqual(["Week 2", "Week one"]);
    expect(tree[1]!.children.map((n) => [n.folder.name, n.depth])).toEqual([["Readings", 2]]);
    expect(folderPath(await h.folders.list(p.id, alice.id), inner.id).map((f) => f.name)).toEqual(["Week one", "Readings"]);

    const events = await h.db.select().from(schema.changeEvents).where(eq(schema.changeEvents.entityType, "folder"));
    expect(events.map((e) => e.action)).toEqual(expect.arrayContaining(["folder.create", "folder.rename", "folder.reorder"]));
  });

  it("goes 10 levels deep and no further", async () => {
    const p = await project();
    const levels = await chain(p.id, MAX_FOLDER_DEPTH);
    expect(await statusOf(folder(p.id, "Too deep", levels[MAX_FOLDER_DEPTH - 1]!.id))).toBe(400);

    // Moving a two-level subtree under level 9 would make 11 levels.
    const other = await folder(p.id, "Other");
    await folder(p.id, "Child", other.id);
    expect(await statusOf(h.folders.move(other.id, { parentId: levels[8]!.id }, alice.id))).toBe(400);
    // Under level 8 it just fits (8 + 2 = 10).
    expect((await h.folders.move(other.id, { parentId: levels[7]!.id }, alice.id)).parentId).toBe(levels[7]!.id);
  });

  it("holds at most 200 folders in a project", async () => {
    const p = await project();
    await h.db.insert(schema.folders).values(
      Array.from({ length: MAX_FOLDERS_PER_PROJECT - 1 }, (_, i) => ({
        workspaceId: alice.workspaceId,
        projectId: p.id,
        name: `F${i}`,
        position: i,
        createdByUserId: alice.id,
      })),
    );
    await folder(p.id, "The 200th");
    expect(await statusOf(folder(p.id, "The 201st"))).toBe(400);
    // Another project has its own allowance.
    const q = await project("Other");
    expect((await folder(q.id, "Fine")).projectId).toBe(q.id);
  });

  it("refuses a parent in another project, and moving a folder to another project", async () => {
    const p = await project();
    const q = await project("Other");
    const there = await folder(q.id, "There");
    expect(await statusOf(folder(p.id, "Here", there.id))).toBe(400);
    const here = await folder(p.id, "Here");
    expect(await statusOf(h.folders.move(here.id, { parentId: there.id }, alice.id))).toBe(400);
    expect(await statusOf(h.folders.move(here.id, { parentId: null, projectId: q.id }, alice.id))).toBe(400);
  });

  it("never moves a folder into itself or one of its own sub-folders", async () => {
    const p = await project();
    const [top, mid, low] = await chain(p.id, 3);
    expect(await statusOf(h.folders.move(top!.id, { parentId: top!.id }, alice.id))).toBe(400);
    expect(await statusOf(h.folders.move(top!.id, { parentId: mid!.id }, alice.id))).toBe(400);
    expect(await statusOf(h.folders.move(top!.id, { parentId: low!.id }, alice.id))).toBe(400);
    // The other way round is fine: the lowest folder comes up to the top level, after `top`.
    const moved = await h.folders.move(low!.id, { parentId: null }, alice.id);
    expect(moved).toMatchObject({ parentId: null, position: 1 });
  });
});

describe("the tree helper", () => {
  it("sends orphans and cycles to the top level, once each", () => {
    const f = (id: string, parentId: string | null, position = 0) => ({ id, parentId, position, name: id });
    const tree = buildFolderTree([f("a", null), f("b", "a"), f("orphan", "gone"), f("x", "y"), f("y", "x"), f("self", "self")]);
    const ids: string[] = [];
    const walk = (nodes: typeof tree) => nodes.forEach((n) => (ids.push(n.folder.id), walk(n.children)));
    walk(tree);
    expect(ids.sort()).toEqual(["a", "b", "orphan", "self", "x", "y"]);
    expect(tree.find((n) => n.folder.id === "a")!.children.map((n) => n.folder.id)).toEqual(["b"]);
    expect(folderPath([f("x", "y"), f("y", "x")], "x").map((n) => n.id)).toEqual(["y", "x"]);
  });
});

describe("the database refuses", () => {
  it("an item whose folder is in another project", async () => {
    const p = await project();
    const q = await project("Other");
    const f = await folder(p.id, "F");
    const note = await h.pages.create(alice.workspaceId, { title: "N", projectId: q.id }, alice.id);
    await expect(h.db.update(schema.pages).set({ folderId: f.id }).where(eq(schema.pages.id, note.id))).rejects.toThrow();
  });

  it("a folder without a project", async () => {
    const p = await project();
    const f = await folder(p.id, "F");
    const deck = await h.decks.create(alice.workspaceId, { title: "D" }, alice.id);
    await expect(h.db.update(schema.decks).set({ folderId: f.id }).where(eq(schema.decks.id, deck.id))).rejects.toThrow();
  });

  it("a stack's own note in a folder", async () => {
    const p = await project();
    const f = await folder(p.id, "F");
    const { noteId } = await h.stacks.create(alice.workspaceId, { name: "S", projectId: p.id }, alice.id);
    // Without the project: a folder needs one. With it: a stack's note can't be in a project.
    await expect(h.db.update(schema.pages).set({ folderId: f.id }).where(eq(schema.pages.id, noteId))).rejects.toThrow();
    await expect(
      h.db.update(schema.pages).set({ folderId: f.id, projectId: p.id }).where(eq(schema.pages.id, noteId)),
    ).rejects.toThrow();
  });

  it("a folder whose parent is in another project", async () => {
    const p = await project();
    const q = await project("Other");
    const parent = await folder(p.id, "Parent");
    await expect(
      h.db.insert(schema.folders).values({ workspaceId: alice.workspaceId, projectId: q.id, parentId: parent.id, name: "Child", createdByUserId: alice.id }),
    ).rejects.toThrow();
  });
});

describe("making items in folders", () => {
  it("a folder on its own picks the project; given both, they must agree", async () => {
    const p = await project();
    const q = await project("Other");
    const f = await folder(p.id, "F");
    const note = await h.pages.create(alice.workspaceId, { title: "N", folderId: f.id }, alice.id);
    expect(note).toMatchObject({ projectId: p.id, folderId: f.id });
    const canvas = await h.canvases.create(alice.workspaceId, { title: "C", projectId: p.id, folderId: f.id }, alice.id);
    expect(canvas).toMatchObject({ projectId: p.id, folderId: f.id });
    const { stack } = await h.stacks.create(alice.workspaceId, { name: "S", folderId: f.id }, alice.id);
    expect(stack).toMatchObject({ projectId: p.id, folderId: f.id });
    const deck = await h.decks.create(alice.workspaceId, { title: "D", folderId: f.id }, alice.id);
    expect(deck).toMatchObject({ projectId: p.id, folderId: f.id });
    expect(await statusOf(h.pages.create(alice.workspaceId, { title: "X", projectId: q.id, folderId: f.id }, alice.id))).toBe(400);
    expect(await statusOf(h.pages.create(alice.workspaceId, { title: "X", folderId: generateId("fld") }, alice.id))).toBe(404);
  });

  it("not in someone else's folder", async () => {
    const p = await project();
    const f = await folder(p.id, "F");
    expect(await statusOf(h.pages.create(bob.workspaceId, { title: "X", folderId: f.id }, bob.id))).toBe(404);
  });

  it("a deck made from a project follows the folder tree; one made from a note goes in its folder", async () => {
    const p = await project();
    const b = await folder(p.id, "B");
    const a = await folder(p.id, "A");
    await h.folders.reorder(p.id, { ids: [b.id, a.id] }, alice.id);
    const inA = await folder(p.id, "Inside A", a.id);
    await h.pages.create(alice.workspaceId, { title: "Zed (top)", projectId: p.id }, alice.id);
    await h.pages.create(alice.workspaceId, { title: "In A", folderId: a.id }, alice.id);
    await h.pages.create(alice.workspaceId, { title: "In B", folderId: b.id }, alice.id);
    const deep = await h.pages.create(alice.workspaceId, { title: "Deep", folderId: inA.id }, alice.id);
    const deck = await h.decks.createFromSource(alice.workspaceId, { source: { kind: "project", id: p.id, split: "heading" }, textToNotes: true, onePerSlide: true, design: "rules" }, alice.id);
    const { slideTitle } = await import("@octonote/slides/core");
    const titles = (deck.document as { slides: never[] }).slides.map((s) => slideTitle(s));
    expect(titles).toEqual(["Course", "Zed (top)", "In B", "In A", "Deep"]);
    expect(deck).toMatchObject({ projectId: p.id, folderId: null });

    const fromNote = await h.decks.createFromSource(alice.workspaceId, { source: { kind: "page", id: deep.id, split: "heading" }, textToNotes: true, onePerSlide: true, design: "rules" }, alice.id);
    expect(fromNote).toMatchObject({ projectId: p.id, folderId: inA.id });
  });
});

describe("moving items", () => {
  it("between folders of a project, for all five kinds", async () => {
    const p = await project();
    const f = await folder(p.id, "F");
    const g = await folder(p.id, "G", f.id);
    const note = await h.pages.create(alice.workspaceId, { title: "N", projectId: p.id }, alice.id);
    const canvas = await h.canvases.create(alice.workspaceId, { title: "C", projectId: p.id }, alice.id);
    const { stack } = await h.stacks.create(alice.workspaceId, { name: "S", projectId: p.id }, alice.id);
    const deck = await h.decks.create(alice.workspaceId, { title: "D", projectId: p.id }, alice.id);
    const studio = await studioItem(alice, p.id, null);

    expect((await h.pages.moveToProject(note.id, p.id, alice.id, g.id)).folderId).toBe(g.id);
    expect((await h.canvases.moveToProject(canvas.id, p.id, alice.id, g.id)).folderId).toBe(g.id);
    expect((await h.stacks.moveToProject(stack.id, p.id, alice.id, g.id)).folderId).toBe(g.id);
    expect((await h.decks.moveToProject(deck.id, p.id, alice.id, g.id)).folderId).toBe(g.id);
    await h.db.update(schema.studioItems).set({ folderId: g.id }).where(eq(schema.studioItems.id, studio.id));

    // Same project, no folder given: stays where it is. Folder null: the project's top level.
    expect((await h.pages.moveToProject(note.id, p.id, alice.id)).folderId).toBe(g.id);
    expect((await h.pages.moveToProject(note.id, p.id, alice.id, null)).folderId).toBeNull();
    // A folder of another project is refused.
    const q = await project("Other");
    const there = await folder(q.id, "There");
    expect(await statusOf(h.pages.moveToProject(note.id, p.id, alice.id, there.id))).toBe(400);
    // …but moving into that project, into that folder, is fine.
    expect(await h.pages.moveToProject(note.id, q.id, alice.id, there.id)).toMatchObject({ projectId: q.id, folderId: there.id });
    expect(await statusOf(h.pages.moveToProject(note.id, null, alice.id, there.id))).toBe(400);
  });

  it("to another project, or out of one, clears the folder", async () => {
    const p = await project();
    const q = await project("Other");
    const f = await folder(p.id, "F");
    const note = await h.pages.create(alice.workspaceId, { title: "N", folderId: f.id }, alice.id);
    const canvas = await h.canvases.create(alice.workspaceId, { title: "C", folderId: f.id }, alice.id);
    const { stack } = await h.stacks.create(alice.workspaceId, { name: "S", folderId: f.id }, alice.id);
    const deck = await h.decks.create(alice.workspaceId, { title: "D", folderId: f.id }, alice.id);

    expect(await h.pages.moveToProject(note.id, q.id, alice.id)).toMatchObject({ projectId: q.id, folderId: null });
    expect(await h.canvases.moveToProject(canvas.id, null, alice.id)).toMatchObject({ projectId: null, folderId: null });
    expect(await h.stacks.moveToProject(stack.id, q.id, alice.id)).toMatchObject({ projectId: q.id, folderId: null });
    expect(await h.decks.moveToProject(deck.id, null, alice.id)).toMatchObject({ projectId: null, folderId: null });
    const [event] = await h.db.select().from(schema.changeEvents).where(eq(schema.changeEvents.action, "page.move"));
    expect(event).toMatchObject({ before: { projectId: p.id, folderId: f.id }, after: { projectId: q.id, folderId: null } });
  });

  it("an editor of the project moves items between its folders, but can't take them out of it", async () => {
    const p = await project();
    const q = await project("Other");
    await shareProject(p.id, bob, "editor");
    await shareProject(q.id, bob, "editor");
    const f = await folder(p.id, "Made by Bob", null, bob);
    const note = await h.pages.create(alice.workspaceId, { title: "Alice's", projectId: p.id }, alice.id);

    expect((await h.pages.moveToProject(note.id, p.id, bob.id, f.id)).folderId).toBe(f.id);
    expect((await h.pages.moveToProject(note.id, p.id, bob.id, null)).folderId).toBeNull();
    expect(await statusOf(h.pages.moveToProject(note.id, q.id, bob.id))).toBe(403);
    expect(await statusOf(h.pages.moveToProject(note.id, null, bob.id))).toBe(403);
    expect((await pageRow(note.id)).projectId).toBe(p.id);
    // Bob also renames, moves and deletes folders there.
    await h.folders.rename(f.id, { name: "Bob's" }, bob.id);
    await h.folders.delete(f.id, bob.id);
  });

  it("studio items stay their maker's to move", async () => {
    const p = await project();
    const q = await project("Other");
    await shareProject(p.id, bob, "editor");
    const f = await folder(p.id, "F");
    const studio = studioService();
    const item = await studioItem(alice, p.id, null, true);
    expect(await studio.moveToProject(alice.id, item.id, p.id, f.id)).toMatchObject({ projectId: p.id, folderId: f.id });
    // Kept within the project, cleared when it leaves.
    expect((await studio.moveToProject(alice.id, item.id, p.id)).folderId).toBe(f.id);
    expect(await studio.moveToProject(alice.id, item.id, q.id)).toMatchObject({ projectId: q.id, folderId: null });
    await studio.moveToProject(alice.id, item.id, p.id, f.id);
    // An editor of the project can't move someone else's item, and doesn't see where it's kept.
    expect(await statusOf(studio.moveToProject(bob.id, item.id, p.id, null))).toBe(404);
    expect(await studio.get(bob.id, item.id)).toMatchObject({ projectId: null, folderId: null });
  });
});

describe("deleting", () => {
  it("a folder moves its items (deleted ones too) and sub-folders up a level", async () => {
    const p = await project();
    const parent = await folder(p.id, "Parent");
    const sibling = await folder(p.id, "Sibling", parent.id);
    const doomed = await folder(p.id, "Doomed", parent.id);
    const sub1 = await folder(p.id, "Sub 1", doomed.id);
    const sub2 = await folder(p.id, "Sub 2", doomed.id);
    const note = await h.pages.create(alice.workspaceId, { title: "Live", folderId: doomed.id }, alice.id);
    const binned = await h.pages.create(alice.workspaceId, { title: "Binned", folderId: doomed.id }, alice.id);
    await h.pages.softDelete(binned.id, alice.id);
    const { stack } = await h.stacks.create(alice.workspaceId, { name: "S", folderId: doomed.id }, alice.id);
    const studio = await studioItem(bob, p.id, doomed.id);

    await h.folders.delete(doomed.id, alice.id);

    const left = await h.folders.list(p.id, alice.id);
    expect(left.find((f) => f.id === doomed.id)).toBeUndefined();
    const under = left.filter((f) => f.parentId === parent.id).sort((a, b) => a.position - b.position);
    expect(under.map((f) => f.id)).toEqual([sibling.id, sub1.id, sub2.id]);
    expect((await pageRow(note.id)).folderId).toBe(parent.id);
    expect((await pageRow(binned.id)).folderId).toBe(parent.id);
    const [s] = await h.db.select().from(schema.stacks).where(eq(schema.stacks.id, stack.id));
    expect(s!.folderId).toBe(parent.id);
    const [st] = await h.db.select().from(schema.studioItems).where(eq(schema.studioItems.id, studio.id));
    expect(st!.folderId).toBe(parent.id);

    // A top-level folder's contents go to the project's top level.
    await h.folders.delete(parent.id, alice.id);
    expect((await pageRow(note.id))).toMatchObject({ projectId: p.id, folderId: null });
    expect((await h.folders.list(p.id, alice.id)).filter((f) => f.parentId === null).map((f) => f.id)).toEqual([sibling.id, sub1.id, sub2.id]);
  });

  it("a project removes its folders, and its items go to the top level", async () => {
    const p = await project();
    const [top, low] = await chain(p.id, 2);
    const note = await h.pages.create(alice.workspaceId, { title: "N", folderId: low!.id }, alice.id);
    const deck = await h.decks.create(alice.workspaceId, { title: "D", folderId: top!.id }, alice.id);
    const studio = await studioItem(alice, p.id, low!.id);

    await h.projects.delete(p.id, alice.id);

    expect(await h.db.select().from(schema.folders).where(eq(schema.folders.projectId, p.id))).toEqual([]);
    expect(await pageRow(note.id)).toMatchObject({ projectId: null, folderId: null, deletedAt: null });
    const [d] = await h.db.select().from(schema.decks).where(eq(schema.decks.id, deck.id));
    expect(d).toMatchObject({ projectId: null, folderId: null });
    const [st] = await h.db.select().from(schema.studioItems).where(eq(schema.studioItems.id, studio.id));
    expect(st).toMatchObject({ projectId: null, folderId: null });
    const [event] = await h.db.select().from(schema.changeEvents).where(eq(schema.changeEvents.action, "project.delete"));
    expect(event!.after).toEqual({ foldersDeleted: 2 });
  });
});

describe("permissions", () => {
  it("a viewer can list folders but not change them", async () => {
    const p = await project();
    const f = await folder(p.id, "F");
    await shareProject(p.id, bob, "viewer");
    expect((await h.folders.list(p.id, bob.id)).map((x) => x.id)).toEqual([f.id]);
    expect((await h.projects.getContents(p.id, bob.id)).folders.map((x) => x.id)).toEqual([f.id]);
    expect(await statusOf(folder(p.id, "Mine", null, bob))).toBe(403);
    expect(await statusOf(h.folders.rename(f.id, { name: "X" }, bob.id))).toBe(403);
    expect(await statusOf(h.folders.move(f.id, { parentId: null }, bob.id))).toBe(403);
    expect(await statusOf(h.folders.reorder(p.id, { ids: [f.id] }, bob.id))).toBe(403);
    expect(await statusOf(h.folders.delete(f.id, bob.id))).toBe(403);
    const note = await h.pages.create(alice.workspaceId, { title: "N", projectId: p.id }, alice.id);
    expect(await statusOf(h.pages.moveToProject(note.id, p.id, bob.id, f.id))).toBe(403);
  });

  it("a stranger gets 404 for everything", async () => {
    const p = await project();
    const f = await folder(p.id, "F");
    expect(await statusOf(h.folders.list(p.id, carol.id))).toBe(404);
    expect(await statusOf(h.folders.list(p.id, null))).toBe(404);
    expect(await statusOf(folder(p.id, "X", null, carol))).toBe(404);
    expect(await statusOf(h.folders.rename(f.id, { name: "X" }, carol.id))).toBe(404);
    expect(await statusOf(h.folders.move(f.id, { parentId: null }, carol.id))).toBe(404);
    expect(await statusOf(h.folders.reorder(p.id, { ids: [] }, carol.id))).toBe(404);
    expect(await statusOf(h.folders.delete(f.id, carol.id))).toBe(404);
    expect(await statusOf(h.folders.listForWorkspace(alice.workspaceId, carol.id))).not.toBe(200);
    expect((await h.folders.listForWorkspace(alice.workspaceId, alice.id)).map((x) => x.id)).toEqual([f.id]);
  });

  it("access to the project reaches the deepest folder, and moving between folders changes nothing", async () => {
    const p = await project();
    const levels = await chain(p.id, MAX_FOLDER_DEPTH);
    const deepest = levels[MAX_FOLDER_DEPTH - 1]!;
    const note = await h.pages.create(alice.workspaceId, { title: "Deep", folderId: deepest.id }, alice.id);
    const view = (who: string | null) => statusOf(h.permissions.require(who, { kind: "page", id: note.id }, "view"));
    expect(await view(bob.id)).toBe(404);
    await shareProject(p.id, bob, "viewer");
    expect(await view(bob.id)).toBe(200);
    expect(await view(carol.id)).toBe(404);

    await h.pages.moveToProject(note.id, p.id, alice.id, levels[0]!.id);
    expect(await view(bob.id)).toBe(200);
    expect(await view(carol.id)).toBe(404);
    expect(await view(null)).toBe(404);

    // "Anyone with the link" on the project reaches it in any folder, signed out too.
    await h.settings.setGeneralAccess("project", p.id, { linkAccess: "anyone_with_link", linkRole: "viewer" }, alice.id);
    await h.pages.moveToProject(note.id, p.id, alice.id, deepest.id);
    expect(await view(null)).toBe(200);
    expect((await h.folders.list(p.id, null)).length).toBe(MAX_FOLDER_DEPTH);
  });
});

describe("published projects", () => {
  it("list their folders and each item's folder", async () => {
    const p = await project();
    const f = await folder(p.id, "Week 1");
    const g = await folder(p.id, "Readings", f.id);
    const note = await h.pages.create(alice.workspaceId, { title: "Top", projectId: p.id }, alice.id);
    const inner = await h.pages.create(alice.workspaceId, { title: "Inner", folderId: g.id }, alice.id);
    const deck = await h.decks.create(alice.workspaceId, { title: "Slides", folderId: f.id }, alice.id);
    const { publicSlug } = await h.settings.setPublished("project", p.id, true, alice.id);

    const view = await h.public.getBySlug(publicSlug!);
    const resource = view.resource as Extract<typeof view.resource, { kind: "project" }>;
    expect(resource.folders).toEqual(
      expect.arrayContaining([
        { id: f.id, parentId: null, name: "Week 1", position: 0 },
        { id: g.id, parentId: f.id, name: "Readings", position: 0 },
      ]),
    );
    expect(resource.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: note.id, folderId: null }),
        expect.objectContaining({ id: inner.id, folderId: g.id }),
        expect.objectContaining({ id: deck.id, folderId: f.id }),
      ]),
    );
    // An item in a deep folder opens under the project's slug.
    expect((await h.public.getChild(publicSlug!, "page", inner.id)).resource.id).toBe(inner.id);
    // Contents in the app carry folderId too.
    const contents = await h.projects.getContents(p.id, alice.id);
    expect(contents.notes.find((n) => n.id === inner.id)!.folderId).toBe(g.id);
    expect(contents.folders.map((x) => x.id).sort()).toEqual([f.id, g.id].sort());
  });

  it("never show other people's private studio items", async () => {
    const p = await project();
    await shareProject(p.id, bob, "editor");
    const f = await folder(p.id, "F");
    const bobs = await studioItem(bob, p.id, f.id);
    const published = await studioItem(bob, p.id, f.id, true);
    const { publicSlug } = await h.settings.setPublished("project", p.id, true, alice.id);
    const view = await h.public.getBySlug(publicSlug!);
    const resource = view.resource as Extract<typeof view.resource, { kind: "project" }>;
    expect(resource.items.some((i) => i.id === bobs.id || i.id === published.id)).toBe(false);
    // In the app: Alice sees Bob's published one only; Bob sees both, with their folder.
    expect((await h.projects.getContents(p.id, alice.id)).studio.map((s) => s.id)).toEqual([published.id]);
    const bobSees = (await h.projects.getContents(p.id, bob.id)).studio;
    expect(bobSees.map((s) => s.id).sort()).toEqual([bobs.id, published.id].sort());
    expect(bobSees.every((s) => s.folderId === f.id)).toBe(true);
  });

  it("an item of an unpublished project is 404 under another project's slug", async () => {
    const published = await project("Open");
    await folder(published.id, "F");
    const hidden = await project("Closed");
    const hf = await folder(hidden.id, "Secret folder");
    const secret = await h.pages.create(alice.workspaceId, { title: "Secret", folderId: hf.id }, alice.id);
    const { publicSlug } = await h.settings.setPublished("project", published.id, true, alice.id);
    expect(await statusOf(h.public.getChild(publicSlug!, "page", secret.id))).toBe(404);
    expect(await statusOf(h.public.getChild(publicSlug!, "project", hidden.id))).toBe(404);
  });
});
