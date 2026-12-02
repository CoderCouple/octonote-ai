"use client";

import { WATERMARK_FULL_MIN, WATERMARK_TEXT, WATERMARK_URL, withWatermark } from "@octonote/shared";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { OctopusMark } from "@/components/octopus-mark";
import { cn } from "@/lib/utils";

/**
 * Whether what leaves this page carries the badge. On by default; the page's
 * content decides (a Pro workspace can hide it) through `BadgeSetting`.
 */
export const useBadgeSetting = create<{ show: boolean }>(() => ({ show: true }));

/** Adds the "Octonote AI" badge to an exported SVG (and so to PNGs and PDFs made from it), unless hidden. */
export const exportWatermark = (svg: string) => (useBadgeSetting.getState().show ? withWatermark(svg) : svg);

/** Tells this page's exports whether to carry the badge; back to the default when it goes. */
export function BadgeSetting({ show }: { show: boolean }) {
  useEffect(() => {
    useBadgeSetting.setState({ show });
    return () => useBadgeSetting.setState({ show: true });
  }, [show]);
  return null;
}

/** A published page's badge, and the same choice for its downloads. */
export function PublicBadge({ show }: { show: boolean }) {
  return (
    <>
      <BadgeSetting show={show} />
      {show ? <MadeWithBadge /> : null}
    </>
  );
}

const TONES = {
  // The app's own colours: light or dark with the page.
  auto: "bg-background/95 text-foreground-strong border-border",
  light: "bg-white/95 text-stone-900 border-black/10",
  dark: "bg-[#17181b]/95 text-stone-50 border-white/15",
} as const;
const PAPER = { auto: "var(--background)", light: "#ffffff", dark: "#17181b" } as const;

/**
 * The "Octonote AI" badge in the bottom-right corner of everything that
 * leaves Octonote. With room (480 × 240 px) it shows the octopus and the
 * name; with less, the octopus alone. `fixed` pins it to the window (pages);
 * `absolute` to its positioned parent (an embed's slide, a printed page).
 */
export function MadeWithBadge({
  position = "fixed",
  tone = "auto",
  compact: forced,
  className,
}: {
  position?: "fixed" | "absolute";
  tone?: keyof typeof TONES;
  compact?: boolean;
  className?: string;
}) {
  const self = useRef<HTMLAnchorElement>(null);
  const [small, setSmall] = useState(false);
  // Inside something drawn scaled down (a slide in an embed), the badge keeps its own size on screen.
  const [unscale, setUnscale] = useState(1);
  useEffect(() => {
    const el = self.current;
    const room = position === "fixed" ? null : (el?.offsetParent as HTMLElement | null);
    const measure = () => {
      const rect = room?.getBoundingClientRect();
      const w = rect ? rect.width : window.innerWidth;
      const h = rect ? rect.height : window.innerHeight;
      setSmall(w < WATERMARK_FULL_MIN.width || h < WATERMARK_FULL_MIN.height);
      setUnscale(room && rect && room.offsetWidth ? room.offsetWidth / rect.width : 1);
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = room ? new ResizeObserver(measure) : null;
    if (room) observer!.observe(room);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [position]);
  const compact = forced ?? small;
  return (
    <a
      ref={self}
      href={WATERMARK_URL}
      target="_blank"
      rel="noopener"
      aria-label={`Made with ${WATERMARK_TEXT}`}
      title={`Made with ${WATERMARK_TEXT}`}
      data-octonote-badge=""
      style={unscale > 1.01 ? { transform: `scale(${unscale})`, transformOrigin: "100% 100%" } : undefined}
      className={cn(
        position === "fixed" ? "fixed right-4 bottom-4" : "absolute right-3 bottom-3",
        "z-30 inline-flex h-7 items-center rounded-full border text-xs font-semibold tracking-tight no-underline shadow-[0_1px_2px_rgba(0,0,0,0.06),0_4px_12px_-4px_rgba(0,0,0,0.14)] backdrop-blur-sm transition-opacity hover:opacity-90 print:shadow-none",
        compact ? "w-7 justify-center" : "gap-1.5 pr-[11px] pl-2",
        TONES[tone],
        className,
      )}
    >
      <OctopusMark className="size-4" paper={PAPER[tone]} />
      {compact ? null : <span>{WATERMARK_TEXT}</span>}
    </a>
  );
}
