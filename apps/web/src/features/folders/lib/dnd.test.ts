import { buildFolderTree, MAX_FOLDER_DEPTH } from "@octonote/shared";
import { describe, expect, it } from "vitest";
import { OTHER_PROJECT, planDrop, siblingIds, withOrder, zoneAt } from "./dnd";

const f = (id: string, parentId: string | null, position = 0) => ({ id, parentId, position, name: id });

// a › b › c, then d and e at the top level.
const folders = [f("a", null, 0), f("b", "a"), f("c", "b"), f("d", null, 1), f("e", null, 2)];
const tree = buildFolderTree(folders);
const P = "ntb_1";
const folder = (folderId: string) => ({ type: "folder" as const, projectId: P, folderId });
const at = (folderId: string | null, projectId: string | null = P) => ({ projectId, folderId });

describe("drop zones", () => {
  const rect = { left: 0, top: 100, width: 200, height: 40 };
  it("uses the edges for before/after only when asked", () => {
    expect(zoneAt(rect, { x: 50, y: 104 }, "y", true)).toBe("before");
    expect(zoneAt(rect, { x: 50, y: 120 }, "y", true)).toBe("into");
    expect(zoneAt(rect, { x: 50, y: 138 }, "y", true)).toBe("after");
    expect(zoneAt(rect, { x: 190, y: 104 }, "x", true)).toBe("after");
    expect(zoneAt(rect, { x: 50, y: 104 }, "y", false)).toBe("into");
  });
});

describe("planning a drop", () => {
  it("moves items between folders of the same project only", () => {
    const item = { type: "item" as const, projectId: P, folderId: "b" };
    expect(planDrop(tree, item, at("d"))).toEqual({ kind: "move-item", projectId: P, folderId: "d" });
    expect(planDrop(tree, item, at(null))).toEqual({ kind: "move-item", projectId: P, folderId: null });
    expect(planDrop(tree, item, at("b"))).toEqual({ kind: "none" });
    expect(planDrop(tree, item, at(null, "ntb_2"))).toEqual({ kind: "refused", reason: OTHER_PROJECT });
    // Not in a project: drag and drop never puts it in one.
    expect(planDrop(tree, { type: "item", projectId: null, folderId: null }, at(null)).kind).toBe("refused");
    expect(planDrop(tree, item, at(null, null)).kind).toBe("refused");
  });

  it("moves a folder into another, never into itself or its own sub-folders", () => {
    expect(planDrop(tree, folder("d"), at("c"))).toEqual({ kind: "move-folder", parentId: "c", move: true, order: null });
    expect(planDrop(tree, folder("a"), at("c"))).toMatchObject({ kind: "refused", reason: "A folder can't go inside itself." });
    expect(planDrop(tree, folder("b"), at("a"))).toEqual({ kind: "none" });
    expect(planDrop(tree, folder("b"), at(null))).toEqual({ kind: "move-folder", parentId: null, move: true, order: null });
    expect(planDrop(tree, folder("d"), at(null))).toEqual({ kind: "none" });
    expect(planDrop(tree, folder("d"), at("e", "ntb_2")).kind).toBe("refused");
  });

  it("refuses nesting past the maximum depth", () => {
    // A chain as deep as allowed, and a two-level folder (x › y) to drop into it.
    const chain = Array.from({ length: MAX_FOLDER_DEPTH }, (_, i) => f(`l${i}`, i ? `l${i - 1}` : null));
    const deep = buildFolderTree([...chain, f("x", null, 5), f("y", "x")]);
    expect(planDrop(deep, folder("x"), at(`l${MAX_FOLDER_DEPTH - 3}`))).toMatchObject({ kind: "move-folder" });
    expect(planDrop(deep, folder("x"), at(`l${MAX_FOLDER_DEPTH - 2}`))).toMatchObject({ kind: "refused", reason: "That would nest folders more than 10 levels deep." });
  });

  it("reorders siblings from the edges, and moves next to a folder elsewhere", () => {
    expect(siblingIds(tree, null)).toEqual(["a", "d", "e"]);
    expect(planDrop(tree, folder("e"), at("a"), "before")).toEqual({
      kind: "move-folder",
      parentId: null,
      move: false,
      order: ["e", "a", "d"],
    });
    expect(planDrop(tree, folder("a"), at("d"), "after")).toEqual({
      kind: "move-folder",
      parentId: null,
      move: false,
      order: ["d", "a", "e"],
    });
    // Already there.
    expect(planDrop(tree, folder("d"), at("a"), "after")).toEqual({ kind: "none" });
    // Next to a folder under another parent: moves there too.
    expect(planDrop(tree, folder("e"), at("b"), "before")).toEqual({
      kind: "move-folder",
      parentId: "a",
      move: true,
      order: ["e", "b"],
    });
    // Into, from the middle.
    expect(planDrop(tree, folder("e"), at("d"), "into")).toMatchObject({ parentId: "d", move: true });
  });

  it("shows a new order before the server answers", () => {
    const next = withOrder(folders, null, ["e", "a", "d"]);
    expect(buildFolderTree(next).map((n) => n.folder.id)).toEqual(["e", "a", "d"]);
  });
});
