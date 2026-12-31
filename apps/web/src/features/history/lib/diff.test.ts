import { describe, expect, it } from "vitest";
import { contentLines, diffLines, diffStats } from "./diff";
import { relativeTime, whoLabel } from "./format";

describe("diffLines", () => {
  it("marks nothing when both sides match", () => {
    const ops = diffLines(["a", "b"], ["a", "b"]);
    expect(ops.every((o) => o.type === "same")).toBe(true);
    expect(diffStats(ops)).toEqual({ added: 0, removed: 0 });
  });

  it("finds an inserted line in the middle", () => {
    expect(diffLines(["a", "c"], ["a", "b", "c"])).toEqual([
      { type: "same", text: "a" },
      { type: "added", text: "b" },
      { type: "same", text: "c" },
    ]);
  });

  it("shows a changed line as removed then added", () => {
    expect(diffLines(["a", "old", "c"], ["a", "new", "c"])).toEqual([
      { type: "same", text: "a" },
      { type: "removed", text: "old" },
      { type: "added", text: "new" },
      { type: "same", text: "c" },
    ]);
  });

  it("handles one side empty", () => {
    expect(diffLines([], ["x", "y"]).map((o) => o.type)).toEqual(["added", "added"]);
    expect(diffLines(["x"], []).map((o) => o.type)).toEqual(["removed"]);
  });

  it("keeps lines both sides share when others move around", () => {
    const ops = diffLines(["a", "b", "c", "d"], ["b", "x", "d", "e"]);
    expect(ops.filter((o) => o.type === "same").map((o) => o.text)).toEqual(["b", "d"]);
    expect(diffStats(ops)).toEqual({ added: 2, removed: 2 });
  });

  it("rebuilds both sides from the ops", () => {
    const before = ["one", "two", "three", "four", "five"];
    const after = ["zero", "two", "three", "3.5", "five", "six"];
    const ops = diffLines(before, after);
    expect(ops.filter((o) => o.type !== "added").map((o) => o.text)).toEqual(before);
    expect(ops.filter((o) => o.type !== "removed").map((o) => o.text)).toEqual(after);
  });
});

describe("contentLines", () => {
  it("uses a note's markdown, dropping blank lines", () => {
    expect(contentLines("page", { document: [], contentMd: "# Title\n\nHello\n\n- a\n" })).toEqual(["# Title", "Hello", "- a"]);
  });

  it("reads BlockNote blocks when there is no markdown", () => {
    const doc = [
      { type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Plan" }], children: [] },
      {
        type: "bulletListItem",
        props: {},
        content: [{ type: "link", href: "https://x", content: [{ type: "text", text: "link" }] }],
        children: [{ type: "paragraph", props: {}, content: [{ type: "text", text: "nested" }], children: [] }],
      },
      { type: "checkListItem", props: { checked: true }, content: [{ type: "text", text: "done" }], children: [] },
      { type: "paragraph", props: {}, content: [], children: [] },
      { type: "image", props: { url: "https://x/y.png" }, children: [] },
      { type: "codeBlock", props: {}, content: [{ type: "text", text: "a = 1\nb = 2" }], children: [] },
    ];
    expect(contentLines("page", { document: doc })).toEqual(["## Plan", "- link", "  nested", "[x] done", "[image]", "a = 1", "b = 2"]);
  });

  it("gives a canvas one line per item", () => {
    const doc = {
      version: 1,
      items: [
        { id: "1", type: "shape", text: "Login", x: 0, y: 0, w: 1, h: 1 },
        { id: "2", type: "line", text: "calls", x: 0, y: 0, w: 1, h: 1 },
        { id: "3", type: "pen", points: [], x: 0, y: 0, w: 1, h: 1 },
        { id: "4", type: "figure", source: "flowchart TD\nA-->B", x: 0, y: 0, w: 1, h: 1 },
      ],
    };
    expect(contentLines("canvas", { document: doc })).toEqual(["Shape: Login", "Arrow: calls", "Drawing", "Figure: flowchart TD"]);
  });

  it("collects text from a deck document", () => {
    const doc = { slides: [{ title: "Intro", body: "Point one\nPoint two", id: "s1" }, { title: "End" }] };
    expect(contentLines("deck", { document: doc })).toEqual(["Intro", "Point one", "Point two", "End"]);
  });
});

describe("whoLabel / relativeTime", () => {
  const sunil = { id: "usr_1", name: "Sunil" };
  it("names the person, you, or the agent working for someone", () => {
    expect(whoLabel(sunil, "web", null, "usr_1")).toBe("You");
    expect(whoLabel(sunil, "web", null, "usr_2")).toBe("Sunil");
    expect(whoLabel(sunil, "cli", "claude-code", "usr_1")).toBe("Claude Code for Sunil");
    expect(whoLabel(sunil, "cli", null, "usr_2")).toBe("Sunil via the CLI");
    expect(whoLabel(null, "web", null, null)).toBe("Someone");
  });

  it("says how long ago", () => {
    const now = Date.parse("2026-12-30T12:00:00Z");
    expect(relativeTime("2026-12-30T11:59:40Z", now)).toBe("Just now");
    expect(relativeTime("2026-12-30T11:55:00Z", now)).toBe("5 min ago");
    expect(relativeTime("2026-12-30T09:00:00Z", now)).toBe("3 h ago");
    expect(relativeTime("2026-12-29T10:00:00Z", now)).toBe("Yesterday");
    expect(relativeTime("2026-12-26T12:00:00Z", now)).toBe("4 days ago");
  });
});
