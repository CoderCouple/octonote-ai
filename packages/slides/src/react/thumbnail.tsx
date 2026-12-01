import { memo, useEffect, useRef, useState } from "react";
import type { DeckDocument, DeckSlide } from "../model.js";
import { SlideView, type SlideRenderers } from "./slide-view.js";
import { SlideStage } from "./stage.js";
import { SlideOutline } from "./outline.js";

export interface SlideThumbnailProps extends SlideRenderers {
  deck: DeckDocument;
  slide: DeckSlide;
}

/**
 * The slide itself, drawn small: real text, tables, diagrams and blocks
 * (apps and videos as tiles), with every animation at its end state. It is
 * drawn once it scrolls near the view; until then, and when the slide is
 * empty of anything to draw, the outline stands in.
 */
export const SlideThumbnail = memo(function SlideThumbnail({ deck, slide, ...renderers }: SlideThumbnailProps) {
  const host = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = host.current;
    if (!el || seen) return;
    const win = el.ownerDocument.defaultView;
    if (!win?.IntersectionObserver) {
      setSeen(true);
      return;
    }
    const io = new win.IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "400px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return (
    <div ref={host} className="osl-thumb">
      {seen ? (
        <SlideStage aspect={deck.aspect} fit="width">
          <SlideView deck={deck} slide={slide} mode="preview" animate={false} {...renderers} />
        </SlideStage>
      ) : (
        <SlideOutline slide={slide} aspect={deck.aspect} />
      )}
    </div>
  );
});
