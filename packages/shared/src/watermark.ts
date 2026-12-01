/**
 * The "Octonote AI" badge that goes on everything that leaves Octonote:
 * published pages, embeds, exported images, PDFs and videos. With room
 * (480 × 240 px or more) it's the octopus and the name; with less, the
 * octopus alone. Bottom-right, light or dark to suit what's behind it.
 */
import { octopusSvg } from "./octopus";

export const WATERMARK_TEXT = "Octonote AI";
export const WATERMARK_URL = "https://octonote.ai/?ref=badge";
/** Smaller than this (px), only the octopus shows. */
export const WATERMARK_FULL_MIN = { width: 480, height: 240 } as const;

/** The badge at its base size: a 28 px pill, a 16 px octopus, 12 px text. */
const BASE = { h: 28, pad: 8, mark: 16, gap: 6, text: 70, tail: 11, inset: 12 } as const;
const FULL_W = BASE.pad + BASE.mark + BASE.gap + BASE.text + BASE.tail;

const COLORS = {
  light: { bg: "#ffffff", ink: "#1c1917", border: "rgba(0,0,0,0.1)" },
  dark: { bg: "#17181b", ink: "#fafaf9", border: "rgba(255,255,255,0.16)" },
} as const;

export interface WatermarkOptions {
  /** A dark badge, for dark pages, slides and videos. */
  dark?: boolean;
  /** Force the small (octopus only) or full badge instead of choosing by size. */
  compact?: boolean;
}

export interface WatermarkBox {
  compact: boolean;
  /** Scale from the base size. */
  scale: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where the badge goes on a picture `width` × `height` (in the picture's own
 * units, usually px): it grows with the picture (bigger videos, bigger badge)
 * but never below readable.
 */
export function watermarkBox(width: number, height: number, { compact }: WatermarkOptions = {}): WatermarkBox {
  const small = compact ?? (width < WATERMARK_FULL_MIN.width || height < WATERMARK_FULL_MIN.height);
  const scale = Math.min(4, Math.max(0.8, Math.min(width, height) / 600));
  const w = (small ? BASE.h : FULL_W) * scale;
  const h = BASE.h * scale;
  const inset = Math.max(BASE.inset * scale, Math.min(width, height) * 0.02);
  return { compact: small, scale, width: w, height: h, x: width - w - inset, y: height - h - inset };
}

/**
 * The badge as an SVG fragment (a `<g>`) for a picture `width` × `height`,
 * to put last inside its `<svg>` so it draws on top.
 */
export function watermarkSvg(width: number, height: number, options: WatermarkOptions = {}): string {
  const box = watermarkBox(width, height, options);
  const c = COLORS[options.dark ? "dark" : "light"];
  const r = BASE.h / 2;
  const w = box.compact ? BASE.h : FULL_W;
  const markX = box.compact ? (BASE.h - BASE.mark) / 2 : BASE.pad;
  const mark = octopusSvg({ ink: c.ink, paper: c.bg, size: BASE.mark }).replace("<svg ", `<svg x="${markX}" y="${(BASE.h - BASE.mark) / 2}" `);
  const text = box.compact
    ? ""
    : `<text x="${BASE.pad + BASE.mark + BASE.gap}" y="18.2" font-family="Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif" font-size="12" font-weight="600" fill="${c.ink}" textLength="${BASE.text}" lengthAdjust="spacingAndGlyphs">${WATERMARK_TEXT}</text>`;
  return (
    `<g class="octonote-watermark" transform="translate(${round(box.x)} ${round(box.y)}) scale(${round(box.scale)})" aria-label="Made with ${WATERMARK_TEXT}">` +
    `<rect width="${w}" height="${BASE.h}" rx="${r}" fill="${c.bg}" fill-opacity="0.94" stroke="${c.border}" stroke-width="1"/>` +
    mark +
    text +
    `</g>`
  );
}

/** Adds the badge to a whole SVG document (before its closing tag), sized from its viewBox or width/height. */
export function withWatermark(svg: string, options: WatermarkOptions = {}): string {
  const size = svgSize(svg);
  if (!size) return svg;
  const at = svg.lastIndexOf("</svg>");
  if (at < 0) return svg;
  const badge = watermarkSvg(size.width, size.height, { ...options, ...(options.compact === undefined ? { compact: isCompactFor(size) } : {}) });
  const placed = size.x || size.y ? `<g transform="translate(${size.x} ${size.y})">${badge}</g>` : badge;
  return svg.slice(0, at) + placed + svg.slice(at);
}

/** The picture's size in its own units (viewBox), and in pixels when width/height say so. */
function svgSize(svg: string): { x: number; y: number; width: number; height: number; px?: { width: number; height: number } } | null {
  const open = svg.match(/<svg\b[^>]*>/)?.[0];
  if (!open) return null;
  const view = open.match(/viewBox="\s*([-\d.e]+)[\s,]+([-\d.e]+)[\s,]+([\d.e]+)[\s,]+([\d.e]+)\s*"/);
  const pw = Number(open.match(/\bwidth="([\d.]+)(px)?"/)?.[1]);
  const ph = Number(open.match(/\bheight="([\d.]+)(px)?"/)?.[1]);
  const px = pw > 0 && ph > 0 ? { width: pw, height: ph } : undefined;
  if (view) {
    const [, x, y, w, h] = view.map(Number) as [number, number, number, number, number];
    return { x, y, width: w, height: h, ...(px ? { px } : {}) };
  }
  return px ? { x: 0, y: 0, ...px, px } : null;
}

/** Full or compact by the size it will be seen at: its pixel size when given, else its units. */
function isCompactFor(size: { width: number; height: number; px?: { width: number; height: number } }): boolean {
  const s = size.px ?? size;
  return s.width < WATERMARK_FULL_MIN.width || s.height < WATERMARK_FULL_MIN.height;
}

const round = (n: number) => Math.round(n * 100) / 100;
