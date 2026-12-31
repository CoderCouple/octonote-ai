import { describe, expect, it } from "vitest";

import { buildPaletteItems } from "./items";
import { fuzzyScore, normalize, rankItems } from "./ranking";
import { entryFromPath, pushRecent, readRecent, rememberRecent, RECENT_LIMIT, type RecentEntry } from "./recent";

const noRecent = () => -1;
const titles = (list: { title: string }[]) => list.map((i) => i.title);

describe("fuzzyScore", () => {
  it("matches nothing for letters that aren't there in order", () => {
    expect(fuzzyScore("xyz", "Roadmap")).toBeNull();
    expect(fuzzyScore("pamdaor", "Roadmap")).toBeNull();
  });

  it("ranks exact > prefix > word start > substring > scattered letters", () => {
    const exact = fuzzyScore("plan", "Plan")!;
    const prefix = fuzzyScore("plan", "Planning notes")!;
    const wordStart = fuzzyScore("plan", "IDE plan")!;
    const inside = fuzzyScore("plan", "Explanation")!;
    const scattered = fuzzyScore("pln", "Planning")!;
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(wordStart);
    expect(wordStart).toBeGreaterThan(inside);
    expect(inside).toBeGreaterThan(scattered);
  });

  it("ignores case, accents and extra spaces", () => {
    expect(normalize("  Café   Notes ")).toBe("cafe notes");
    expect(fuzzyScore("CAFE", "café menu")).not.toBeNull();
  });

  it("finds every word of the query in any order", () => {
    expect(fuzzyScore("plan ide", "Octonote IDE plan")).not.toBeNull();
  });

  it("prefers letters at word starts (initials)", () => {
    expect(fuzzyScore("odp", "Octonote Desktop plan")!).toBeGreaterThan(fuzzyScore("odp", "goodbye pal")!);
  });

  it("drops widely scattered matches", () => {
    expect(fuzzyScore("ae", "a" + "x".repeat(200) + "e")).toBeNull();
  });
});

describe("rankItems", () => {
  const items = [
    { title: "Explanation of routing" },
    { title: "Roadmap" },
    { title: "Road trip" },
    { title: "Q1 plan", path: "Research" },
    { title: "Untitled", path: "Roadmaps / 2027" },
  ];

  it("orders matches best first and leaves out the rest", () => {
    expect(titles(rankItems(items, "road", noRecent))).toEqual(["Roadmap", "Road trip", "Untitled"]);
  });

  it("counts a path match for much less than a title match", () => {
    const ranked = titles(rankItems(items, "roadmap", noRecent));
    expect(ranked[0]).toBe("Roadmap");
    expect(ranked).toContain("Untitled");
  });

  it("lifts recently opened items in a near-tie", () => {
    const recent = (i: { title: string }) => (i.title === "Road trip" ? 0 : -1);
    expect(titles(rankItems(items, "road", recent)).slice(0, 2)).toEqual(["Road trip", "Roadmap"]);
  });

  it("doesn't let recency beat a much better match", () => {
    const recent = (i: { title: string }) => (i.title === "Explanation of routing" ? 0 : -1);
    expect(titles(rankItems(items, "road", recent))[0]).not.toBe("Explanation of routing");
  });

  it("with an empty query returns only recent items, most recent first", () => {
    const order = ["Q1 plan", "Roadmap"];
    const recent = (i: { title: string }) => order.indexOf(i.title);
    expect(titles(rankItems(items, "  ", recent))).toEqual(["Q1 plan", "Roadmap"]);
  });

  it("caps the list", () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ title: `Note ${i}` }));
    expect(rankItems(many, "note", noRecent, 50)).toHaveLength(50);
  });
});

describe("buildPaletteItems", () => {
  it("gives each item its project and folder path", () => {
    const list = buildPaletteItems({
      projects: [{ id: "ntb_1", name: "Research" }],
      folders: [
        { id: "fld_1", projectId: "ntb_1", parentId: null, name: "Q1" },
        { id: "fld_2", projectId: "ntb_1", parentId: "fld_1", name: "Drafts" },
      ],
      notes: [
        { id: "pag_1", title: "Deep", projectId: "ntb_1", folderId: "fld_2" },
        { id: "pag_2", title: "Loose", projectId: null, folderId: null },
      ],
      canvases: [{ id: "cnv_1", title: "Top", projectId: "ntb_1", folderId: null }],
      stacks: [{ id: "stk_1", name: "Pair", projectId: "ntb_1", folderId: "fld_missing" }],
      decks: [],
    });
    const path = (id: string) => list.find((i) => i.id === id)?.path;
    expect(path("pag_1")).toBe("Research / Q1 / Drafts");
    expect(path("pag_2")).toBe("");
    expect(path("cnv_1")).toBe("Research");
    expect(path("stk_1")).toBe("Research");
    expect(list.find((i) => i.id === "ntb_1")).toMatchObject({ kind: "project", title: "Research" });
    expect(list.find((i) => i.id === "stk_1")).toMatchObject({ kind: "stack", title: "Pair" });
  });

  it("survives a folder cycle", () => {
    const list = buildPaletteItems({
      projects: [{ id: "ntb_1", name: "P" }],
      folders: [
        { id: "a", projectId: "ntb_1", parentId: "b", name: "A" },
        { id: "b", projectId: "ntb_1", parentId: "a", name: "B" },
      ],
      notes: [{ id: "pag_1", title: "N", projectId: "ntb_1", folderId: "a" }],
      canvases: [],
      stacks: [],
      decks: [],
    });
    expect(list[0]!.path.startsWith("P / ")).toBe(true);
  });
});

describe("recent items", () => {
  function memoryStorage() {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  }

  it("keeps the newest 10, moving a reopened item to the front", () => {
    let list: RecentEntry[] = Array.from({ length: RECENT_LIMIT }, (_, i) => ({ kind: "page", id: `pag_${i}` }));
    list = pushRecent(list, { kind: "page", id: "pag_5" });
    expect(list[0]!.id).toBe("pag_5");
    expect(list).toHaveLength(RECENT_LIMIT);
    list = pushRecent(list, { kind: "canvas", id: "cnv_new" });
    expect(list[0]!.id).toBe("cnv_new");
    expect(list).toHaveLength(RECENT_LIMIT);
    expect(list.some((e) => e.id === "pag_9")).toBe(false);
  });

  it("remembers per workspace and ignores junk in storage", () => {
    const store = memoryStorage();
    rememberRecent("ws_1", { kind: "deck", id: "dck_1" }, store);
    expect(readRecent("ws_1", store)).toEqual([{ kind: "deck", id: "dck_1" }]);
    expect(readRecent("ws_2", store)).toEqual([]);
    store.setItem("octonote:palette-recent:ws_3", "not json");
    expect(readRecent("ws_3", store)).toEqual([]);
    store.setItem("octonote:palette-recent:ws_4", JSON.stringify([{ kind: "evil", id: "x" }, { kind: "page", id: "pag_1" }]));
    expect(readRecent("ws_4", store)).toEqual([{ kind: "page", id: "pag_1" }]);
  });

  it("reads the item a route opens", () => {
    expect(entryFromPath("/n/pag_1")).toEqual({ kind: "page", id: "pag_1" });
    expect(entryFromPath("/stack/stk_1/anything")).toEqual({ kind: "stack", id: "stk_1" });
    expect(entryFromPath("/project/ntb_1")).toEqual({ kind: "project", id: "ntb_1" });
    expect(entryFromPath("/workspace/notes")).toBeNull();
  });
});
