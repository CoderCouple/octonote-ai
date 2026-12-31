import { beforeEach, describe, expect, it } from "vitest";
import {
  kindOfId,
  readSaved,
  selectFocusedItem,
  useIdeStore,
  type IdeItem,
} from "./ide-store";

// Node has no localStorage; a Map-backed stand-in is enough.
const memory = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, v),
  removeItem: (k: string) => void memory.delete(k),
};

const note: IdeItem = { kind: "page", id: "pag_1", title: "Note" };
const canvas: IdeItem = { kind: "canvas", id: "cnv_1", title: "Canvas" };
const deck: IdeItem = { kind: "deck", id: "dck_1", title: "Deck" };

const store = () => useIdeStore.getState();
const ids = (group: number) => store().groups[group]?.tabs.map((t) => t.id);

beforeEach(() => {
  memory.clear();
  useIdeStore.setState({
    groups: [{ id: "g_start", tabs: [], active: null }],
    focused: 0,
    mounted: false,
    terminalOpen: false,
    historyOpen: false,
    split: 0.5,
    workspaceId: null,
  });
});

describe("openItem", () => {
  it("adds a tab after the active one and activates it", () => {
    store().openItem(note);
    store().openItem(canvas);
    store().activate(0, "pag_1");
    store().openItem(deck);
    expect(ids(0)).toEqual(["pag_1", "dck_1", "cnv_1"]);
    expect(store().groups[0]!.active).toBe("dck_1");
  });

  it("focuses an item that is already open instead of opening it twice", () => {
    store().openItem(note);
    store().openItem(canvas);
    store().openItem({ ...note, title: "Renamed" });
    expect(ids(0)).toEqual(["pag_1", "cnv_1"]);
    expect(store().groups[0]!.active).toBe("pag_1");
    expect(store().groups[0]!.tabs[0]!.title).toBe("Renamed");
  });

  it("keeps the old title when the new one is empty", () => {
    store().openItem(note);
    store().openItem({ ...note, title: "" });
    expect(store().groups[0]!.tabs[0]!.title).toBe("Note");
  });

  it("opens side by side in a new second group and focuses it", () => {
    store().openItem(note);
    store().openItem(canvas, { side: true });
    expect(store().groups).toHaveLength(2);
    expect(ids(0)).toEqual(["pag_1"]);
    expect(ids(1)).toEqual(["cnv_1"]);
    expect(store().focused).toBe(1);
  });

  it("opens in the focused group, or the other one when side by side", () => {
    store().openItem(note);
    store().openItem(canvas, { side: true });
    store().openItem(deck);
    expect(ids(1)).toEqual(["cnv_1", "dck_1"]);
    store().openItem(
      { kind: "page", id: "pag_2", title: "Two" },
      { side: true },
    );
    expect(ids(0)).toEqual(["pag_1", "pag_2"]);
    expect(store().focused).toBe(0);
  });

  it("moves an item to the other group rather than showing it twice", () => {
    store().openItem(note);
    store().openItem(canvas);
    store().openItem(note, { side: true });
    expect(ids(0)).toEqual(["cnv_1"]);
    expect(ids(1)).toEqual(["pag_1"]);
  });

  it("an open item focuses the group it is in", () => {
    store().openItem(note);
    store().openItem(canvas, { side: true });
    store().openItem(note);
    expect(store().focused).toBe(0);
    expect(store().groups).toHaveLength(2);
  });

  it("moving a group's only tab across closes that group", () => {
    store().openItem(note);
    store().openItem(canvas, { side: true });
    store().openItem(canvas, { side: true });
    expect(store().groups).toHaveLength(1);
    expect(ids(0)).toEqual(["pag_1", "cnv_1"]);
    expect(store().focused).toBe(0);
    expect(selectFocusedItem(store())?.id).toBe("cnv_1");
  });
});

describe("closeTab", () => {
  it("activates the tab to the right, else the one to the left", () => {
    store().openItem(note);
    store().openItem(canvas);
    store().openItem(deck);
    store().activate(0, "cnv_1");
    store().closeTab(0, "cnv_1");
    expect(store().groups[0]!.active).toBe("dck_1");
    store().closeTab(0, "dck_1");
    expect(store().groups[0]!.active).toBe("pag_1");
    store().closeTab(0, "pag_1");
    expect(store().groups).toEqual([
      { id: expect.any(String), tabs: [], active: null },
    ]);
  });

  it("closing a background tab keeps the active one", () => {
    store().openItem(note);
    store().openItem(canvas);
    store().closeTab(0, "pag_1");
    expect(store().groups[0]!.active).toBe("cnv_1");
  });

  it("an emptied second group goes away", () => {
    store().openItem(note);
    store().openItem(canvas, { side: true });
    store().closeTab(1, "cnv_1");
    expect(store().groups).toHaveLength(1);
    expect(store().focused).toBe(0);
  });

  it("an emptied first group lets the second move left", () => {
    store().openItem(note);
    store().openItem(canvas, { side: true });
    store().closeTab(0, "pag_1");
    expect(store().groups).toHaveLength(1);
    expect(ids(0)).toEqual(["cnv_1"]);
    expect(store().focused).toBe(0);
  });

  it("a group keeps its id when it moves left", () => {
    store().openItem(note);
    store().openItem(canvas, { side: true });
    const [first, second] = store().groups;
    expect(first!.id).not.toBe(second!.id);
    store().closeTab(0, "pag_1");
    expect(store().groups[0]!.id).toBe(second!.id);
  });

  it("opening and closing tabs keeps the group's id", () => {
    const id = store().groups[0]!.id;
    store().openItem(note);
    store().openItem(canvas);
    store().closeTab(0, "pag_1");
    store().activate(0, "cnv_1");
    expect(store().groups[0]!.id).toBe(id);
  });
});

describe("activate, focus and toggles", () => {
  it("activate focuses the group and ignores unknown tabs", () => {
    store().openItem(note);
    store().openItem(canvas, { side: true });
    store().activate(0, "pag_1");
    expect(store().focused).toBe(0);
    store().activate(0, "cnv_1");
    expect(store().groups[0]!.active).toBe("pag_1");
  });

  it("focusGroup can't focus a group that doesn't exist", () => {
    store().focusGroup(1);
    expect(store().focused).toBe(0);
  });

  it("retitle renames the tab wherever it is", () => {
    store().openItem({ ...note, title: "" });
    store().retitle("pag_1", "Loaded");
    expect(store().groups[0]!.tabs[0]!.title).toBe("Loaded");
  });

  it("toggles the terminal and history and clamps the divider", () => {
    store().toggleTerminal();
    store().toggleHistory();
    expect(store().terminalOpen).toBe(true);
    expect(store().historyOpen).toBe(true);
    store().toggleTerminal();
    expect(store().terminalOpen).toBe(false);
    store().setSplit(0.95);
    expect(store().split).toBe(0.8);
    store().setSplit(Number.NaN);
    expect(store().split).toBe(0.5);
  });
});

describe("persistence", () => {
  it("remembers tabs per workspace", () => {
    store().hydrate("ws_a");
    store().openItem(note);
    store().openItem(canvas, { side: true });
    store().hydrate("ws_b");
    expect(ids(0)).toEqual([]);
    store().openItem(deck);
    store().hydrate("ws_a");
    expect(ids(0)).toEqual(["pag_1"]);
    expect(ids(1)).toEqual(["cnv_1"]);
    expect(store().focused).toBe(1);
  });

  it("saves nothing before a workspace is known", () => {
    store().openItem(note);
    expect(memory.size).toBe(0);
  });

  it("ignores malformed saved state", () => {
    memory.set("octonote:ide:ws_x", "{not json");
    expect(readSaved("ws_x")).toBeNull();
    memory.set(
      "octonote:ide:ws_y",
      JSON.stringify({
        groups: [
          {
            tabs: [{ kind: "nope", id: "x", title: "" }, note],
            active: "missing",
          },
          { tabs: [] },
        ],
        focused: 1,
        split: 3,
      }),
    );
    expect(readSaved("ws_y")).toEqual({
      groups: [{ id: expect.any(String), tabs: [note], active: "pag_1" }],
      focused: 0,
      split: 0.8,
    });
  });

  it("keeps saved group ids, and gives older saves without them new ones", () => {
    memory.set(
      "octonote:ide:ws_z",
      JSON.stringify({
        groups: [
          { id: "grp_a", tabs: [note], active: "pag_1" },
          { tabs: [canvas], active: "cnv_1" },
        ],
      }),
    );
    const saved = readSaved("ws_z")!;
    expect(saved.groups[0]!.id).toBe("grp_a");
    expect(saved.groups[1]!.id).toEqual(expect.any(String));
    expect(saved.groups[1]!.id).not.toBe("grp_a");
  });
});

describe("kindOfId", () => {
  it("reads the kind from the id prefix", () => {
    expect(kindOfId("pag_1")).toBe("page");
    expect(kindOfId("cnv_1")).toBe("canvas");
    expect(kindOfId("stk_1")).toBe("stack");
    expect(kindOfId("prj_1")).toBe("stack");
    expect(kindOfId("dck_1")).toBe("deck");
    expect(kindOfId("ntb_1")).toBeNull();
  });
});
