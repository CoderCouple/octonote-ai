/**
 * Grid views: list endpoints carry what a card shows — a stack's canvas
 * thumbnail, a project's item counts — and a published project's items
 * carry a thumbnail, a note excerpt and reading time.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness";

const THUMB = "https://proj.supabase.co/storage/v1/object/public/canvas-thumbnails/x.png";

let h: Harness;
let alice: Awaited<ReturnType<Harness["signIn"]>>;

beforeEach(async () => {
  process.env.SUPABASE_URL = "https://proj.supabase.co";
  h = await createHarness();
  alice = await h.signIn("alice@example.com");
});

async function slugOf(id: string) {
  const [row] = await h.db.query.projects.findMany({ where: (n, { eq }) => eq(n.id, id), limit: 1 });
  return row!.publicSlug!;
}

describe("list endpoints for grid cards", () => {
  it("a stack in the list carries its canvas's thumbnail", async () => {
    const { canvasId, stack } = await h.stacks.create(alice.workspaceId, { name: "Shortener" }, alice.id);
    expect((await h.stacks.listForWorkspace(alice.workspaceId, alice.id))[0]!.thumbnailUrl).toBeNull();
    await h.canvases.update(canvasId, { thumbnailUrl: THUMB }, alice.id);
    const [row] = await h.stacks.listForWorkspace(alice.workspaceId, alice.id);
    expect(row!.id).toBe(stack.id);
    expect(row!.thumbnailUrl).toBe(THUMB);
  });

  it("a project in the list counts its live items by kind", async () => {
    const nb = await h.projects.create(alice.workspaceId, { name: "Guides" }, alice.id);
    const ws = alice.workspaceId;
    await h.pages.create(ws, { title: "One", projectId: nb.id }, alice.id);
    const gone = await h.pages.create(ws, { title: "Two", projectId: nb.id }, alice.id);
    await h.canvases.create(ws, { title: "Board", projectId: nb.id }, alice.id);
    await h.stacks.create(ws, { name: "Proj", projectId: nb.id }, alice.id);
    await h.decks.create(ws, { title: "Talk", projectId: nb.id }, alice.id);
    const goneDeck = await h.decks.create(ws, { title: "Old talk", projectId: nb.id }, alice.id);
    // Outside the project: not counted. Nor is a stack's own note/canvas.
    await h.pages.create(ws, { title: "Loose" }, alice.id);
    await h.pages.softDelete(gone.id, alice.id);
    await h.decks.softDelete(goneDeck.id, alice.id);

    const [row] = await h.projects.listForWorkspace(ws, alice.id);
    expect(row!.counts).toEqual({ notes: 1, canvases: 1, stacks: 1, decks: 1, studio: 0, folders: 0 });
  });
});

describe("published project items", () => {
  it("carry a thumbnail, an excerpt and reading time per item", async () => {
    const ws = alice.workspaceId;
    const nb = await h.projects.create(ws, { name: "Guides" }, alice.id);
    const note = await h.pages.create(ws, { title: "Caching", projectId: nb.id }, alice.id);
    await h.pages.update(
      note.id,
      { contentMd: `# Caching\n\n**Caches** keep hot data close. ${"word ".repeat(400)}` },
      alice.id,
    );
    const canvas = await h.canvases.create(ws, { title: "Board", projectId: nb.id }, alice.id);
    await h.canvases.update(canvas.id, { thumbnailUrl: THUMB }, alice.id);
    const { stack, noteId, canvasId } = await h.stacks.create(
      ws,
      { name: "Shortener", projectId: nb.id },
      alice.id,
    );
    await h.pages.update(noteId, { contentMd: "Short codes map to long URLs." }, alice.id);
    await h.canvases.update(canvasId, { thumbnailUrl: THUMB }, alice.id);
    await h.settings.setPublished("project", nb.id, true, alice.id);

    const view = await h.public.getBySlug(await slugOf(nb.id));
    if (view.resource.kind !== "project") throw new Error("expected a project");
    const byId = new Map(view.resource.items.map((i) => [i.id, i]));

    expect(byId.get(note.id)).toMatchObject({
      thumbnailUrl: null,
      minutes: 2,
    });
    // Markdown is stripped and the repeated title dropped.
    expect(byId.get(note.id)!.excerpt).toMatch(/^Caches keep hot data close\./);
    expect(byId.get(canvas.id)).toMatchObject({ thumbnailUrl: THUMB, excerpt: null, minutes: null });
    expect(byId.get(stack.id)).toMatchObject({
      thumbnailUrl: THUMB,
      excerpt: "Short codes map to long URLs.",
      minutes: 1,
    });
  });

  it("a note with an image shows it; a stack without a canvas picture shows its note's image", async () => {
    const ws = alice.workspaceId;
    const nb = await h.projects.create(ws, { name: "Guides" }, alice.id);
    const IMG = "https://cdn.example.com/diagram.png";
    const withImage = await h.pages.create(ws, { title: "Pictured", projectId: nb.id }, alice.id);
    await h.pages.update(withImage.id, { contentMd: `Intro.\n\n\`\`\`\n![not this](https://x.example/code.png)\n\`\`\`\n\n![A diagram](${IMG} "caption")` }, alice.id);
    const unsafe = await h.pages.create(ws, { title: "Data URL", projectId: nb.id }, alice.id);
    await h.pages.update(unsafe.id, { contentMd: "![x](data:image/png;base64,AAAA)" }, alice.id);
    const { stack, noteId } = await h.stacks.create(ws, { name: "Proj", projectId: nb.id }, alice.id);
    await h.pages.update(noteId, { contentMd: `<img src="${IMG}" alt="">` }, alice.id);
    await h.settings.setPublished("project", nb.id, true, alice.id);

    const view = await h.public.getBySlug(await slugOf(nb.id));
    if (view.resource.kind !== "project") throw new Error("expected a project");
    const byId = new Map(view.resource.items.map((i) => [i.id, i]));
    expect(byId.get(withImage.id)!.thumbnailUrl).toBe(IMG);
    expect(byId.get(unsafe.id)!.thumbnailUrl).toBeNull();
    expect(byId.get(stack.id)!.thumbnailUrl).toBe(IMG);
  });
});
