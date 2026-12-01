import { describe, expect, it } from "vitest";
import { applyLayout, changeAspect, fitInside, outsideElements } from "../src/layout.js";
import { heading, paragraph, bullet } from "../src/blocks.js";
import { SLIDE_SIZE, SLIDE_TEMPLATES, type DeckDocument, type DeckSlide, type SlideElement } from "../src/model.js";
import { addAnimation } from "../src/ops.js";

const text = (id: string, x: number, y: number, w: number, h: number, blocks = [paragraph(id)]): SlideElement => ({ id, kind: "text", x, y, w, h, blocks });
const block = (id: string, x: number, y: number, w: number, h: number): SlideElement => ({ id, kind: "block", x, y, w, h, blocks: [{ id: `b-${id}`, type: "table", props: {}, content: undefined, children: [] }] });

function splitSlide(): DeckSlide {
  // A two-column slide as the upgrade makes it: title and points on the left, a table on the right.
  let slide: DeckSlide = {
    id: "s1",
    layout: "split",
    notes: "keep me",
    animations: [],
    elements: [
      text("title", 64, 48, 400, 60, [heading("Kinds of learning", 2)]),
      text("points", 64, 120, 400, 200, [bullet("one"), bullet("two")]),
      block("table", 500, 48, 396, 444),
      { id: "deco", kind: "shape", shape: "rect", x: 0, y: 0, w: 20, h: 540 },
    ],
  };
  slide = addAnimation(slide, "table", "in", "fade").slide;
  return slide;
}

const inside = (slide: DeckSlide, aspect: "16:9" | "4:3" = "16:9") => outsideElements(slide, aspect).length === 0;

describe("applyLayout", () => {
  for (const layout of SLIDE_TEMPLATES) {
    it(`${layout}: keeps every object, its content and its animations, inside the slide`, () => {
      const before = splitSlide();
      const after = applyLayout(before, layout, "16:9");
      expect(after.layout).toBe(layout);
      expect(after.elements.map((e) => e.id).sort()).toEqual(before.elements.map((e) => e.id).sort());
      for (const e of before.elements) {
        const moved = after.elements.find((x) => x.id === e.id)!;
        if ("blocks" in e) expect((moved as typeof e).blocks).toEqual(e.blocks);
      }
      expect(after.animations).toEqual(before.animations);
      expect(after.notes).toBe("keep me");
      expect(inside(after)).toBe(true);
    });
  }

  it("content: title on top, the rest stacked in reading order below it, full width", () => {
    const after = applyLayout(splitSlide(), "content", "16:9");
    const at = (id: string) => after.elements.find((e) => e.id === id)!;
    expect(at("title")).toMatchObject({ x: 64, y: 48, w: 832, role: "title" });
    expect(at("points").y).toBeGreaterThan(at("title").y + at("title").h - 1);
    expect(at("table").y).toBeGreaterThan(at("points").y);
    expect(at("table").w).toBe(832);
    expect(at("deco")).toMatchObject({ x: 0, y: 0, w: 20, h: 540 });
  });

  it("split: words on the left, the table on the right", () => {
    const flat = applyLayout(splitSlide(), "content", "16:9");
    const after = applyLayout(flat, "split", "16:9");
    const at = (id: string) => after.elements.find((e) => e.id === id)!;
    expect(at("points").x).toBe(64);
    expect(at("table").x).toBeGreaterThan(at("points").x + at("points").w);
  });

  it("title: a lone title is centred on the slide", () => {
    const slide: DeckSlide = { id: "t", notes: "", animations: [], elements: [text("t1", 300, 300, 200, 60, [heading("Hello", 1)])] };
    const after = applyLayout(slide, "title", "16:9");
    expect(after.elements[0]).toMatchObject({ x: 80, w: 800, role: "title", style: { vAlign: "middle" } });
  });

  it("locked objects stay put", () => {
    const slide = splitSlide();
    slide.elements[2] = { ...slide.elements[2]!, lock: true };
    const after = applyLayout(slide, "content", "16:9");
    expect(after.elements[2]).toEqual(slide.elements[2]);
  });
});

describe("changeAspect and fitInside", () => {
  const deck = (): DeckDocument => ({ version: 2, theme: "paper", aspect: "16:9", transition: "fade", slides: [splitSlide()] });

  it("16:9 → 4:3 squeezes every object across, so nothing falls off the right", () => {
    const narrow = changeAspect(deck(), "4:3");
    expect(narrow.aspect).toBe("4:3");
    expect(narrow.slides[0]!.elements).toHaveLength(4);
    expect(inside(narrow.slides[0]!, "4:3")).toBe(true);
    const table = narrow.slides[0]!.elements.find((e) => e.id === "table")!;
    expect(table.x + table.w).toBeLessThanOrEqual(SLIDE_SIZE["4:3"].w);
    // And back again lands where it was.
    const wide = changeAspect(narrow, "16:9");
    expect(wide.slides[0]!.elements.find((e) => e.id === "table")).toMatchObject({ x: 500, w: 396 });
  });

  it("fitInside pulls stray objects back and shrinks ones bigger than the slide", () => {
    const slide: DeckSlide = { id: "f", notes: "", animations: [], elements: [block("far", 900, 500, 300, 200), block("huge", 0, 0, 2000, 1000)] };
    expect(outsideElements(slide, "16:9")).toEqual(["far", "huge"]);
    const fixed = fitInside(slide, "16:9");
    expect(inside(fixed)).toBe(true);
    expect(fixed.elements[0]).toMatchObject({ w: 300, h: 200 });
  });
});

describe("applyLayout with a crowded title box", () => {
  it("moves the title box's extra lines into the body, with their animations", () => {
    let slide: DeckSlide = {
      id: "c",
      notes: "",
      animations: [],
      elements: [text("t", 64, 48, 600, 120, [heading("A neuron", 2), paragraph("as a formula"), { id: "math", type: "mathBlock", props: { latex: "y = wx + b" }, content: undefined, children: [] }])],
    };
    slide = addAnimation(slide, "t", "in", "fade", { blockId: "math" }).slide;
    const after = applyLayout(slide, "content", "16:9");
    expect(after.elements).toHaveLength(2);
    const [title, rest] = after.elements as [Extract<SlideElement, { kind: "text" }>, Extract<SlideElement, { kind: "text" }>];
    expect(title.blocks.map((b) => b.type)).toEqual(["heading"]);
    expect(rest.blocks.map((b) => b.id)).toEqual([slide.elements[0]!.kind === "text" ? slide.elements[0]!.blocks[1]!.id : "", "math"]);
    expect(rest.y).toBeGreaterThanOrEqual(title.y + title.h);
    const blocksAfter = after.elements.flatMap((e) => ("blocks" in e ? e.blocks.map((b) => b.id) : []));
    expect(blocksAfter).toHaveLength(3);
    expect(after.animations).toEqual([expect.objectContaining({ elementId: rest.id, blockId: "math" })]);
  });

  it("leaving the section layout takes its grey background with it", () => {
    const s = applyLayout(splitSlide(), "section", "16:9");
    expect(s.background).toBe("surface");
    expect(applyLayout(s, "content", "16:9").background).toBeUndefined();
  });
});
