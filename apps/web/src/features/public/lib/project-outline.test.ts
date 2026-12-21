import { describe, expect, it } from "vitest";
import type { PublicKind } from "../types";
import { countUnder, foldersAbove, openFolderId, projectLevel, projectOutline, readingOrder } from "./project-outline";

const folder = (id: string, parentId: string | null, position = 0) => ({ id, parentId, position, name: id.toUpperCase() });
const item = (id: string, kind: PublicKind, folderId: string | null = null) => ({ id, kind, folderId, title: id });

// Week 1 › Day 1, and Week 2 — in that order.
const folders = [folder("w2", null, 1), folder("w1", null, 0), folder("d1", "w1")];
const items = [
  item("intro", "canvas"),
  item("welcome", "page"),
  item("plan", "page", "w1"),
  item("map", "canvas", "d1"),
  item("lost", "page", "fld_gone"),
  item("recap", "stack", "w2"),
];

describe("published project folders", () => {
  it("opens only a folder of this project", () => {
    expect(openFolderId(folders, "w1")).toBe("w1");
    expect(openFolderId(folders, "fld_other")).toBeNull();
    expect(openFolderId(folders, null)).toBeNull();
  });

  it("lists one level: folders in order, then its items", () => {
    const top = projectLevel(items, folders, null);
    expect(top.folders.map((f) => [f.id, f.itemCount, f.folderCount])).toEqual([
      ["w1", 1, 1],
      ["w2", 1, 0],
    ]);
    // An item whose folder we don't know shows at the top level.
    expect(top.items.map((i) => i.id)).toEqual(["intro", "welcome", "lost"]);
    expect(top.path).toEqual([]);

    const day = projectLevel(items, folders, "d1");
    expect(day.folders).toEqual([]);
    expect(day.items.map((i) => i.id)).toEqual(["map"]);
    expect(day.path.map((f) => f.id)).toEqual(["w1", "d1"]);
  });

  it("reads the top level first, then each folder depth first, notes before canvases", () => {
    const outline = projectOutline(items, folders);
    expect(readingOrder(outline).map((i) => i.id)).toEqual(["welcome", "lost", "intro", "plan", "map", "recap"]);
    expect(countUnder(outline.children[0]!)).toBe(2);
  });

  it("opens the folders above the current item", () => {
    expect(foldersAbove(folders, items[3])).toEqual(["w1", "d1"]);
    expect(foldersAbove(folders, items[0])).toEqual([]);
    expect(foldersAbove(folders, undefined)).toEqual([]);
  });
});
