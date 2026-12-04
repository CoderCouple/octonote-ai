import { describe, expect, it } from "vitest";
import { blockText, designBrief, heading, paragraph, type NoteBlock } from "../src/index.js";
import { planFromDesign } from "../src/design.js";
import { legacyDeckProblems as deckProblems, type LegacySlide } from "../src/legacy.js";

/** A planned (fixed-layout) slide's title: its first heading. */
const slideTitle = (s: LegacySlide) => {
  const h = [...s.main, ...s.side].find((b) => b.type === "heading");
  return (h ? blockText(h) : "").trim();
};

const quiz: NoteBlock = { id: "quiz", type: "interactive", props: { kind: "quiz", spec: JSON.stringify({ title: "Scaling check", questions: [] }) }, children: [] };
const video: NoteBlock = { id: "vid", type: "manimVideo", props: { videoId: "vid_1" }, children: [] };
const canvas = { title: "Diagram", canvasId: "cnv_1", slides: [{ itemId: "f1", title: "Encoder" }], document: { version: 1, items: [] } };

const brief = () =>
  designBrief("Attention", [
    { kind: "note", title: "Attention", blocks: [heading("Why scale", 2), paragraph("Dot products grow."), quiz, video] },
    { kind: "canvas", title: "Diagram", canvas },
  ]);

describe("AI design", () => {
  it("briefs the model with the text and numbered refs for blocks and canvas parts", () => {
    const b = brief();
    expect(b.text).toContain("### Why scale");
    expect(b.text).toContain('[B1: quiz "Scaling check"]');
    expect(b.text).toContain("[B2: explainer video]");
    expect(b.text).toContain('[C3: canvas part "Encoder"]');
    expect([...b.refs.keys()]).toEqual(["B1", "B2", "C3"]);
  });

  it("builds the plan with the source's own blocks, correcting layouts to what each slide holds", () => {
    const plan = {
      slides: [
        { layout: "title", title: "Attention", points: ["How transformers look"], notes: "Hello" },
        { layout: "media", title: "Check yourself", points: ["Answer first"], refs: ["B1"] },
        { layout: "content", title: "Where it sits", refs: ["C3"] },
        { layout: "poster", title: "Recap", points: ["Scale keeps it trainable"], refs: ["B99"] },
        { layout: "title", title: "Part 2" },
      ],
    };
    const deck = planFromDesign(plan, brief());
    expect(deck.slides.map((s) => [s.layout, slideTitle(s)])).toEqual([
      ["title", "Attention"],
      ["split", "Check yourself"],
      ["canvas", "Where it sits"],
      ["content", "Recap"],
      ["section", "Part 2"],
      // The video the plan left out still gets a slide.
      ["media", ""],
    ]);
    expect(deck.slides[1]!.side[0]).toBe(quiz);
    expect(blockText(deck.slides[0]!.main[1]!)).toBe("How transformers look");
    expect(deck.slides[0]!.notes).toBe("Hello");
    expect(deck.slides[5]!.main[0]).toBe(video);
    expect(deck.canvases).toEqual({ cnv_1: canvas.document });
    expect(deckProblems(deck)).toEqual([]);
  });

  it("never trusts the plan: junk gives a title slide plus every block", () => {
    const deck = planFromDesign({ slides: "nope" }, brief());
    expect(deck.slides.map((s) => s.layout)).toEqual(["title", "media", "media", "canvas"]);
    expect(deckProblems(deck)).toEqual([]);
  });

  it("puts code and equations on slides as themselves, and drops the ones the plan leaves out", () => {
    const code: NoteBlock = { id: "code", type: "codeBlock", props: { language: "python" }, content: [{ type: "text", text: "output = np.dot(w, x) + b", styles: {} }], children: [] };
    const math: NoteBlock = { id: "math", type: "mathBlock", props: { latex: "y = w \\cdot x + b" }, children: [] };
    const spare: NoteBlock = { id: "spare", type: "codeBlock", props: { language: "python" }, content: [{ type: "text", text: "print(x)", styles: {} }], children: [] };
    const b = designBrief("Neurons", [{ kind: "note", title: "Neurons", blocks: [heading("A neuron", 2), code, math, spare] }]);
    expect(b.text).toContain("[B1: code (python)]");
    expect(b.text).toContain("output = np.dot(w, x) + b");
    expect(b.text).toContain("[B2: equation]");
    const deck = planFromDesign(
      { slides: [{ layout: "split", title: "One neuron", points: ["Weights times inputs, plus a bias"], refs: ["B1"] }, { layout: "media", title: "The formula", refs: ["B2"] }] },
      b,
    );
    const ids = deck.slides.flatMap((s) => [...s.main, ...s.side].map((x) => x.id));
    expect(ids).toContain("code");
    expect(ids).toContain("math");
    // B3 wasn't planned: optional blocks get no slide of their own at the end.
    expect(ids).not.toContain("spare");
  });

  it("caps points and text", () => {
    const deck = planFromDesign({ slides: [{ layout: "content", title: "x".repeat(500), points: Array(20).fill("p") }] }, designBrief("T", []));
    expect(slideTitle(deck.slides[0]!).length).toBe(90);
    expect(deck.slides[0]!.main.length).toBe(7);
  });
});
