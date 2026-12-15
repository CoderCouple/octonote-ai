import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { slideTitle, visibleDeckSlides, type DeckDocument, type DeckSlide } from "../model.js";
import { clampPosition, nextPosition, previousPosition, type DeckPosition } from "../navigation.js";
import { PresenterView } from "./presenter-view.js";
import { SlideView, type SlideRenderers } from "./slide-view.js";
import { SlideStage, STAGE_SIZE } from "./stage.js";
import { SlideThumbnail } from "./thumbnail.js";
import { morphPairs, runSlideTransition } from "./transition.js";

export interface PresenterProps extends SlideRenderers {
  deck: DeckDocument;
  /** Where to start, among the visible slides. */
  start?: DeckPosition;
  /** Leaving: Esc, the End button, or full screen closed by the browser. */
  onExit: () => void;
  /** Every move, for a live audience to follow. */
  onPositionChange?: (position: DeckPosition, slide: DeckSlide) => void;
  /** Shown in the corner while presenting (a live session's join code). */
  overlay?: ReactNode;
  renderNotes?: (notes: string) => ReactNode;
  /** Extra panels in the presenter view (live answers, questions). */
  presenterAside?: ReactNode;
  /**
   * Present full screen. The host starts it with `enterPresentationFullscreen()`
   * in the click that opens the presenter; leaving full screen (Esc) then ends
   * the presentation. Default true.
   */
  fullscreen?: boolean;
}

/**
 * Full screen for presenting. Call it in the click that starts the
 * presentation: browsers only allow full screen straight from a click.
 */
export function enterPresentationFullscreen(): void {
  if (typeof document === "undefined" || document.fullscreenElement) return;
  void document.documentElement.requestFullscreen?.().catch(() => {});
}

/** Keys clickers and keyboards send for "next" and "back". */
const NEXT_KEYS = new Set(["ArrowRight", "ArrowDown", "PageDown", " ", "n", "N"]);
const BACK_KEYS = new Set(["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p", "P"]);

/** Typing into a block on the slide (a widget's field, an app) must not change slides. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return !!target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='slider'], [role='textbox']");
}

/** Copies the page's styles into the presenter window so blocks look the same there. */
function copyStyles(from: Document, to: Document) {
  to.head.querySelectorAll("[data-osl-copied]").forEach((n) => n.remove());
  from.querySelectorAll('style, link[rel="stylesheet"]').forEach((node) => {
    const copy = node.cloneNode(true) as HTMLElement;
    copy.setAttribute("data-osl-copied", "");
    to.head.appendChild(copy);
  });
  to.documentElement.className = from.documentElement.className;
  const theme = from.documentElement.getAttribute("data-theme");
  if (theme) to.documentElement.setAttribute("data-theme", theme);
  else to.documentElement.removeAttribute("data-theme");
  to.documentElement.style.colorScheme = from.documentElement.style.colorScheme;
}

/**
 * Full-screen presenting: one slide at a time, builds on each click,
 * transitions between slides, a presenter view in its own window, swipe on
 * touch screens, B for a black screen, L for a laser pointer and S for a strip
 * of small slides to jump between.
 */
export function Presenter({ deck, start, onExit, onPositionChange, overlay, renderNotes, presenterAside, fullscreen = true, ...renderers }: PresenterProps) {
  const slides = useMemo(() => visibleDeckSlides(deck), [deck]);
  const [position, setPosition] = useState<DeckPosition>(() => clampPosition(slides, start ?? { slide: 0, step: 0 }));
  const [morph, setMorph] = useState<Map<string, string> | undefined>();
  /** Animations play going forward; going back (or jumping) shows the result at once, as PowerPoint does. */
  const [forward, setForward] = useState(true);
  const [black, setBlack] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [presenterWin, setPresenterWin] = useState<Window | null>(null);
  const [laser, setLaser] = useState(false);
  /** Where the laser dot is (relative to the presenter), while the pointer is over it. */
  const [dot, setDot] = useState<{ x: number; y: number } | null>(null);
  /** Recent positions while the button is held, for the fading line. */
  const [trail, setTrail] = useState<{ x: number; y: number; t: number }[]>([]);
  const [stripOpen, setStripOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  const [startedAt] = useState(() => Date.now());
  const root = useRef<HTMLDivElement>(null);
  const positionRef = useRef(position);
  positionRef.current = position;
  const busy = useRef(false);
  const presenterWinRef = useRef<Window | null>(null);
  presenterWinRef.current = presenterWin;
  const exitRef = useRef(onExit);
  exitRef.current = onExit;

  // A deck edited while presenting (or slides hidden) keeps the position valid.
  useEffect(() => {
    setPosition((p) => {
      const c = clampPosition(slides, p);
      return c.slide === p.slide && c.step === p.step ? p : c;
    });
  }, [slides]);

  const changeRef = useRef(onPositionChange);
  changeRef.current = onPositionChange;
  useEffect(() => {
    const slide = slides[position.slide];
    if (slide) changeRef.current?.(position, slide);
  }, [position, slides]);

  const go = useCallback(
    (target: DeckPosition) => {
      const from = positionRef.current;
      const to = clampPosition(slides, target);
      if (to.slide === from.slide && to.step === from.step) return;
      setBlack(false);
      // One click forward plays; anything else (back, a jump) lands on the result.
      const stepForward = (to.slide === from.slide && to.step === from.step + 1) || (to.slide === from.slide + 1 && to.step === 0);
      setForward(stepForward);
      // Animations play by themselves; only a change of slide runs a transition.
      if (to.slide === from.slide || busy.current) {
        setPosition(to);
        return;
      }
      const next = slides[to.slide]!;
      const kind = next.transition ?? deck.transition;
      // Morph: the old slide's matching objects get names first, then the new slide's.
      const pairs = kind === "morph" ? morphPairs(slides[from.slide]!, next) : null;
      if (pairs) flushSync(() => setMorph(pairs.previous));
      busy.current = true;
      void runSlideTransition(
        kind,
        () =>
          flushSync(() => {
            if (pairs) setMorph(pairs.names);
            setPosition(to);
          }),
        root.current,
        to.slide > from.slide ? 1 : -1,
      ).finally(() => {
        busy.current = false;
        setMorph(undefined);
      });
    },
    [slides, deck.transition],
  );
  const goNext = useCallback(() => go(nextPosition(slides, positionRef.current)), [go, slides]);
  const goBack = useCallback(() => go(previousPosition(slides, positionRef.current)), [go, slides]);

  const end = useCallback(() => {
    presenterWinRef.current?.close();
    if (typeof document !== "undefined" && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    exitRef.current();
  }, []);

  // Keys, in this window and in the presenter window. Digits then Enter jump to a slide.
  const typed = useRef("");
  const onKey = useCallback(
    (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      const key = event.key;
      if (/^[0-9]$/.test(key)) {
        typed.current = (typed.current + key).slice(-4);
        return;
      }
      if (key === "Enter" && typed.current) {
        event.preventDefault();
        go({ slide: Number(typed.current) - 1, step: 0 });
        typed.current = "";
        return;
      }
      typed.current = "";
      if (NEXT_KEYS.has(key) || key === "Enter") goNext();
      else if (BACK_KEYS.has(key)) goBack();
      else if (key === "Home") go({ slide: 0, step: 0 });
      else if (key === "End") go({ slide: slides.length - 1, step: 0 });
      else if (key === "b" || key === "B" || key === ".") setBlack((b) => !b);
      else if (key === "l" || key === "L") setLaser((on) => !on);
      else if (key === "s" || key === "S") setStripOpen((on) => !on);
      else if (key === "Escape") end();
      else return;
      event.preventDefault();
    },
    [go, goNext, goBack, end, slides.length],
  );
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onKey]);
  useEffect(() => {
    if (!presenterWin) return;
    presenterWin.addEventListener("keydown", onKey);
    // Closing the window (or the browser killing it) ends presenter view, not the talk.
    const poll = window.setInterval(() => presenterWin.closed && setPresenterWin(null), 1000);
    return () => {
      presenterWin.removeEventListener("keydown", onKey);
      window.clearInterval(poll);
    };
  }, [presenterWin, onKey]);

  // Leaving full screen (the browser's own Esc) ends the talk, unless the presenter window is up.
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement && !presenterWinRef.current && fullscreen) exitRef.current();
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [fullscreen]);

  // The controls fade while the pointer rests, and the cursor with them.
  useEffect(() => {
    let timer = window.setTimeout(() => setChrome(false), 2500);
    const wake = () => {
      setChrome(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setChrome(false), 2500);
    };
    const el = root.current;
    el?.addEventListener("pointermove", wake);
    el?.addEventListener("pointerdown", wake);
    return () => {
      window.clearTimeout(timer);
      el?.removeEventListener("pointermove", wake);
      el?.removeEventListener("pointerdown", wake);
    };
  }, []);

  // The laser trail fades: old points drop every frame while there are any.
  useEffect(() => {
    if (!trail.length) return;
    const frame = requestAnimationFrame(() => {
      const now = performance.now();
      setTrail((t) => (t.length && now - t.at(-1)!.t > 1500 ? [] : t.filter((p, i) => i === t.length - 1 || now - p.t < 500)));
    });
    return () => cancelAnimationFrame(frame);
  }, [trail]);
  useEffect(() => {
    if (laser) return;
    setTrail([]);
    setDot(null);
  }, [laser]);

  // The strip keeps the current slide in view.
  useEffect(() => {
    if (!stripOpen) return;
    strip.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView?.({ block: "nearest", inline: "center", behavior: "smooth" });
  }, [stripOpen, position.slide]);

  // Swipe left or right on touch screens.
  const swipe = useRef<{ x: number; y: number } | null>(null);

  const openPresenterView = () => {
    // A window opened from full screen drops it; the talk goes on in the window.
    const existing = presenterWinRef.current;
    if (existing && !existing.closed) return existing.focus();
    const win = window.open("", "octonote-presenter-view", "width=1280,height=800");
    if (!win) return;
    win.document.title = "Presenter view";
    win.document.body.innerHTML = "";
    win.document.body.className = "osl-presenter-window";
    copyStyles(document, win.document);
    win.addEventListener("pagehide", () => setPresenterWin(null));
    // Recorded at once: the full-screen exit this window causes fires before React re-renders.
    presenterWinRef.current = win;
    setPresenterWin(win);
  };

  const slide = slides[position.slide];
  const atEnd = nextPosition(slides, position).slide === position.slide && nextPosition(slides, position).step === position.step;
  // Published decks carry no notes, so the button shows only when there are some.
  const hasNotes = slides.some((s) => s.notes.trim());
  const presenterView = (
    <PresenterView
      deck={deck}
      slides={slides}
      position={position}
      startedAt={startedAt}
      onNext={goNext}
      onPrevious={goBack}
      onGoTo={(i) => go({ slide: i, step: 0 })}
      onEnd={end}
      renderNotes={renderNotes}
      aside={presenterAside}
      {...renderers}
    />
  );

  return (
    <div
      ref={root}
      className={`osl-presenter osl-chrome ${chrome ? "" : "osl-idle"}${laser ? " osl-lasering" : ""}`}
      role="dialog"
      aria-label="Presentation"
      aria-modal="true"
      onPointerDown={(e) => {
        if (e.pointerType === "touch") swipe.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerMove={(e) => {
        if (!laser || e.pointerType === "touch") return;
        const rect = e.currentTarget.getBoundingClientRect();
        const at = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        setDot(at);
        // The line draws only while the button (or the trackpad) is pressed.
        if (!(e.buttons & 1)) return;
        const now = performance.now();
        setTrail((t) => [...t.filter((p) => now - p.t < 500), { ...at, t: now }]);
      }}
      onPointerLeave={() => setDot(null)}
      onPointerUp={(e) => {
        const s = swipe.current;
        swipe.current = null;
        if (!s || e.pointerType !== "touch") return;
        const dx = e.clientX - s.x;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(e.clientY - s.y) * 1.5) (dx < 0 ? goNext : goBack)();
      }}
    >
      <SlideStage aspect={deck.aspect} fit="contain" className="osl-presenter-stage">
        {slide ? (
          <div className="osl-transition-root">
            <SlideView deck={deck} slide={slide} step={position.step} animate={forward} morphNames={morph} {...renderers} />
          </div>
        ) : (
          <div className="osl-slide osl-empty">This deck has no slides to show.</div>
        )}
      </SlideStage>
      {black ? (
        <button type="button" className="osl-black" aria-label="Screen off. Press B or click to show the slide." onClick={() => setBlack(false)}>
          <span className="osl-black-hint" aria-hidden="true">
            Click or press B to show the slide
          </span>
        </button>
      ) : null}
      {overlay ? <div className="osl-overlay">{overlay}</div> : null}
      {laser && dot ? (
        <svg className="osl-laser" aria-hidden="true">
          {trail.length > 1 ? (
            <polyline points={trail.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="#ef4444" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" opacity={0.45} />
          ) : null}
          <circle cx={dot.x} cy={dot.y} r={7} fill="#ef4444" />
          <circle cx={dot.x} cy={dot.y} r={14} fill="#ef4444" opacity={0.25} />
        </svg>
      ) : null}
      {stripOpen && slides.length ? (
        <div
          ref={strip}
          className="osl-strip"
          role="list"
          aria-label="Slides"
          // A swipe along the strip scrolls it; it must not change slides.
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
        >
          {slides.map((s, i) => (
            <button
              key={s.id}
              type="button"
              role="listitem"
              className="osl-strip-slide"
              style={{ aspectRatio: `${STAGE_SIZE[deck.aspect].width} / ${STAGE_SIZE[deck.aspect].height}` }}
              aria-current={i === position.slide}
              aria-label={`Slide ${i + 1}`}
              onClick={() => go({ slide: i, step: 0 })}
            >
              <SlideThumbnail deck={deck} slide={s} {...renderers} />
              <span className="osl-strip-num">{i + 1}</span>
            </button>
          ))}
        </div>
      ) : null}
      {notesOpen && slide ? (
        <div className="osl-notes" aria-label="Presenter notes">
          {slide.notes.trim() ? (renderNotes ? renderNotes(slide.notes) : <div className="osl-notes-text">{slide.notes}</div>) : <span className="osl-notes-empty">No notes for this slide.</span>}
        </div>
      ) : null}
      <div className="osl-bar" role="toolbar" aria-label="Presentation controls">
        <button type="button" className="osl-icon" onClick={goBack} disabled={position.slide === 0 && position.step === 0} aria-label="Back">
          <Glyph d="M15 6l-6 6 6 6" />
        </button>
        <span className="osl-count" aria-live="polite">
          {slides.length ? `${position.slide + 1} / ${slides.length}` : "0 / 0"}
        </span>
        {slide && slideTitle(slide) ? <span className="osl-title">{slideTitle(slide)}</span> : null}
        <button type="button" className="osl-icon" onClick={goNext} disabled={atEnd} aria-label="Next">
          <Glyph d="M9 6l6 6-6 6" />
        </button>
        <span className="osl-sep" />
        <button type="button" className="osl-icon" aria-pressed={stripOpen} onClick={() => setStripOpen((on) => !on)} title="Slide strip (S)" aria-label="Slide strip">
          <Glyph d="M3 15h5v5H3zM10 15h5v5h-5zM17 15h4v5h-4zM5 4h14v8H5z" />
        </button>
        <button type="button" className="osl-icon" aria-pressed={laser} onClick={() => setLaser((on) => !on)} title="Laser pointer (L)" aria-label="Laser pointer">
          <Glyph d="M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M12 3v3M12 18v3M3 12h3M18 12h3" />
        </button>
        {hasNotes ? (
          <button type="button" className="osl-icon" aria-pressed={notesOpen} onClick={() => setNotesOpen((on) => !on)} title="Presenter notes" aria-label="Presenter notes">
            <Glyph d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h5" />
          </button>
        ) : null}
        <button type="button" className="osl-icon" aria-pressed={black} onClick={() => setBlack((on) => !on)} title="Black screen (B)" aria-label="Black screen">
          <Glyph d="M3 5h18v12H3zM8 21h8M12 17v4M4 6l16 10" />
        </button>
        <button type="button" className="osl-icon" aria-pressed={!!presenterWin} onClick={openPresenterView} title="Presenter view: this slide, the next one, notes and timer in a separate window" aria-label="Presenter view">
          <Glyph d="M3 5h12v9H3zM17 9h4v10h-9v-3M6 18h6" />
        </button>
        <button type="button" onClick={end} title="End (Esc)">
          End
        </button>
      </div>
      {presenterWin && !presenterWin.closed ? createPortal(presenterView, presenterWin.document.body) : null}
    </div>
  );
}

/** A line icon for the controls (the canvas's presenting icons). */
function Glyph({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
