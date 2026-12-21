import { buildFolderTree, MAX_FOLDER_DEPTH } from "@octonote/shared";
import { describe, expect, it } from "vitest";
import { canMoveFolderTo, canNestUnder, depthOf, subtreeHeight, subtreeIds } from "./tree";

const f = (id: string, parentId: string | null, position = 0) => ({ id, parentId, position, name: id });

// a › b › c, and d at the top level.
const tree = buildFolderTree([f("a", null), f("b", "a"), f("c", "b"), f("d", null, 1)]);

describe("folder tree helpers", () => {
  it("finds a folder's subtree, height and depth", () => {
    expect([...subtreeIds(tree, "a")].sort()).toEqual(["a", "b", "c"]);
    expect(subtreeHeight(tree, "a")).toBe(3);
    expect(subtreeHeight(tree, "c")).toBe(1);
    expect(depthOf(tree, "c")).toBe(3);
    expect(depthOf(tree, null)).toBe(0);
  });

  it("never moves a folder into itself or below itself", () => {
    expect(canMoveFolderTo(tree, "a", "a")).toBe(false);
    expect(canMoveFolderTo(tree, "a", "c")).toBe(false);
    expect(canMoveFolderTo(tree, "a", "d")).toBe(true);
    expect(canMoveFolderTo(tree, "c", null)).toBe(true);
  });

  it("keeps to the maximum depth", () => {
    const chain = Array.from({ length: MAX_FOLDER_DEPTH }, (_, i) => f(`l${i}`, i ? `l${i - 1}` : null));
    const deep = buildFolderTree([...chain, f("x", null, 1), f("y", "x")]);
    expect(canNestUnder(deep, `l${MAX_FOLDER_DEPTH - 1}`)).toBe(false);
    expect(canNestUnder(deep, `l${MAX_FOLDER_DEPTH - 2}`)).toBe(true);
    // x › y is two levels deep: it fits under level 8, not under level 9.
    expect(canMoveFolderTo(deep, "x", `l${MAX_FOLDER_DEPTH - 3}`)).toBe(true);
    expect(canMoveFolderTo(deep, "x", `l${MAX_FOLDER_DEPTH - 2}`)).toBe(false);
  });
});
