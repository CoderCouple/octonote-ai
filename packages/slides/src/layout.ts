/**
 * Rearranging a slide's objects: into a layout you pick, onto a new slide
 * shape, or back inside the slide. Nothing is ever dropped: every object
 * keeps its content, id and animations, and only its box changes.
 */
import { rotatedBounds } from "./geometry.js";
import { stackHeight } from "./upgrade.js";
import { elementId, SLIDE_SIZE, type DeckAspect, type DeckDocument, type DeckSlide, type SlideElement, type SlideTemplate } from "./model.js";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const M = { x: 64, y: 48 };
const GAP = 16;
const COLUMN_GAP = 36;
const round = (n: number) => Math.round(n * 100) / 100;

/** The slide's title: the title box, else the top-most text box that starts with a heading. */
function titleOf(slide: DeckSlide): SlideElement | undefined {
  const texts = slide.elements.filter((e) => e.kind === "text" && !e.lock);
  return (
    texts.find((e) => e.kind === "text" && e.role === "title") ??
    [...texts].sort((a, b) => a.y - b.y).find((e) => e.kind === "text" && e.blocks[0]?.type === "heading")
  );
}

/**
 * Objects stacked top to bottom, each as tall as its content needs (text by
 * its lines at the new width, media by the height they had). When it all
 * doesn't fit, everything shrinks alike (and text shrinks to fit its box);
 * spare room goes to the media.
 */
function stackInto(items: SlideElement[], box: Box): Map<string, Box> {
  const out = new Map<string, Box>();
  if (!items.length) return out;
  const need = new Map(items.map((e) => [e.id, e.kind === "text" ? Math.max(40, stackHeight(e.blocks, box.w)) : Math.max(120, e.h)]));
  const gaps = (items.length - 1) * GAP;
  const total = [...need.values()].reduce((a, b) => a + b, 0) + gaps;
  const media = items.filter((e) => e.kind !== "text");
  if (total < box.h && media.length) {
    const extra = (box.h - total) / media.length;
    for (const e of media) need.set(e.id, need.get(e.id)! + extra);
  }
  const k = total > box.h ? (box.h - gaps) / (total - gaps) : 1;
  let y = box.y;
  for (const e of items) {
    const h = need.get(e.id)! * k;
    out.set(e.id, { x: box.x, y: round(y), w: box.w, h: round(h) });
    y += h + GAP;
  }
  return out;
}

/** Reading order: side by side reads left to right (columns), otherwise top to bottom. */
const reading = (a: SlideElement, b: SlideElement) => (a.y < b.y + b.h && b.y < a.y + a.h ? a.x - b.x || a.y - b.y : a.y - b.y);

/**
 * The slide with its objects arranged by a layout: the title in the title
 * place, everything else (text, blocks, images, canvases) in the body, in
 * reading order. Shapes and locked objects stay where they are. Picking
 * "blank" only brings objects back inside the slide.
 */
export function applyLayout(original: DeckSlide, layout: SlideTemplate, aspect: DeckAspect): DeckSlide {
  const { w: W, h: H } = SLIDE_SIZE[aspect];
  // The grey background the section layout put there goes when the slide stops being a section.
  const slide = original.layout === "section" && layout !== "section" && original.background === "surface" ? { ...original, background: undefined } : original;
  if (!slide.background) delete slide.background;
  if (layout === "blank") return { ...fitInside(slide, aspect), layout };
  return arrange(splitTitle(slide), layout, W, H, aspect);
}

/**
 * A title box that also holds a subtitle, points or a formula keeps only its
 * heading; the rest becomes a text box of its own right under it, taking its
 * paragraph animations along, so the title place doesn't squeeze it.
 */
function splitTitle(slide: DeckSlide): DeckSlide {
  const title = titleOf(slide);
  if (!title || title.kind !== "text" || title.blocks.length < 2) return slide;
  const [head, ...rest] = title.blocks;
  const restIds = new Set(rest.map((b) => b.id));
  const id = elementId();
  const share = rest.length / title.blocks.length;
  const titleH = Math.max(40, title.h * (1 - share));
  const body: SlideElement = { id, kind: "text", x: title.x, y: title.y + titleH, w: title.w, h: Math.max(40, title.h - titleH), blocks: rest, ...(title.style ? { style: { ...title.style, vAlign: undefined } } : {}) };
  const elements = slide.elements.flatMap((e) => (e === title ? [{ ...title, blocks: [head!], h: titleH }, body] : [e]));
  const animations = slide.animations.map((a) => (a.elementId === title.id && a.blockId && restIds.has(a.blockId) ? { ...a, elementId: id } : a));
  return { ...slide, elements, animations };
}

function arrange(slide: DeckSlide, layout: SlideTemplate, W: number, H: number, aspect: DeckAspect): DeckSlide {
  const title = titleOf(slide);
  const body = slide.elements.filter((e) => e !== title && e.kind !== "shape" && !e.lock).sort(reading);
  const boxes = new Map<string, Box>();
  const vMiddle = new Set<string>();

  if (layout === "title" || layout === "section") {
    if (title) {
      boxes.set(title.id, body.length ? { x: 80, y: 110, w: W - 160, h: 150 } : { x: 80, y: M.y, w: W - 160, h: H - M.y * 2 });
      if (!body.length) vMiddle.add(title.id);
    }
    const top = title ? 290 : 110;
    stackInto(body, { x: 80, y: top, w: W - 160, h: H - top - M.y }).forEach((b, id) => boxes.set(id, b));
  } else {
    if (title) boxes.set(title.id, { x: M.x, y: M.y, w: W - M.x * 2, h: 72 });
    const top = title ? M.y + 72 + 20 : M.y;
    const area = { x: M.x, y: top, w: W - M.x * 2, h: H - top - M.y };
    if (layout === "split" && body.length > 1) {
      const colW = (area.w - COLUMN_GAP) / 2;
      // Words on the left, everything else on the right; one kind only splits the list in half.
      let left: SlideElement[] = body.filter((e) => e.kind === "text");
      let right: SlideElement[] = body.filter((e) => e.kind !== "text");
      if (!left.length || !right.length) {
        const half = Math.ceil(body.length / 2);
        left = body.slice(0, half);
        right = body.slice(half);
      }
      stackInto(left, { ...area, w: colW }).forEach((b, id) => boxes.set(id, b));
      stackInto(right, { ...area, x: area.x + colW + COLUMN_GAP, w: colW }).forEach((b, id) => boxes.set(id, b));
    } else {
      stackInto(body, area).forEach((b, id) => boxes.set(id, b));
    }
  }

  const elements = slide.elements.map((e) => {
    const box = boxes.get(e.id);
    if (!box) return e;
    const next = { ...e, ...box } as SlideElement;
    delete next.rotate;
    if (e === title && next.kind === "text") {
      next.role = "title";
      const style = { ...next.style };
      if (vMiddle.has(e.id)) style.vAlign = "middle";
      else delete style.vAlign;
      next.style = Object.keys(style).length ? style : undefined;
      if (!next.style) delete next.style;
    }
    return next;
  });
  const arranged: DeckSlide = { ...slide, elements, layout };
  if (layout === "section" && !slide.background) arranged.background = "surface";
  return fitInside(arranged, aspect);
}

/** Objects that reach past the slide's edges (by more than a pixel). */
export function outsideElements(slide: DeckSlide, aspect: DeckAspect): string[] {
  const { w: W, h: H } = SLIDE_SIZE[aspect];
  return slide.elements
    .filter((e) => {
      const b = e.rotate ? rotatedBounds(e, e.rotate) : e;
      return b.x < -1 || b.y < -1 || b.x + b.w > W + 1 || b.y + b.h > H + 1;
    })
    .map((e) => e.id);
}

/** Every object moved (and, when bigger than the slide, shrunk) to sit inside it. */
export function fitInside(slide: DeckSlide, aspect: DeckAspect): DeckSlide {
  const { w: W, h: H } = SLIDE_SIZE[aspect];
  const outside = new Set(outsideElements(slide, aspect));
  if (!outside.size) return slide;
  const elements = slide.elements.map((e) => {
    if (!outside.has(e.id)) return e;
    let { x, y, w, h } = e;
    const b0 = e.rotate ? rotatedBounds(e, e.rotate) : e;
    const k = Math.min(1, W / b0.w, H / b0.h);
    if (k < 1) {
      const cx = x + w / 2;
      const cy = y + h / 2;
      w *= k;
      h *= k;
      x = cx - w / 2;
      y = cy - h / 2;
    }
    const b = e.rotate ? rotatedBounds({ x, y, w, h }, e.rotate) : { x, y, w, h };
    const dx = b.x < 0 ? -b.x : b.x + b.w > W ? W - (b.x + b.w) : 0;
    const dy = b.y < 0 ? -b.y : b.y + b.h > H ? H - (b.y + b.h) : 0;
    return { ...e, x: round(x + dx), y: round(y + dy), w: round(w), h: round(h) } as SlideElement;
  });
  return { ...slide, elements };
}

/**
 * The deck on a new slide shape. Slides keep their height, so every object
 * is stretched or squeezed across the new width (text re-wraps, media keep
 * their proportions inside their box) and nothing falls off the edge.
 */
export function changeAspect(deck: DeckDocument, aspect: DeckAspect): DeckDocument {
  if (deck.aspect === aspect) return deck;
  const k = SLIDE_SIZE[aspect].w / SLIDE_SIZE[deck.aspect].w;
  const slides = deck.slides.map((slide) =>
    fitInside({ ...slide, elements: slide.elements.map((e) => ({ ...e, x: round(e.x * k), w: round(e.w * k) }) as SlideElement) }, aspect),
  );
  return { ...deck, aspect, slides };
}
