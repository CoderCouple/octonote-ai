import type React from 'react';
import { swatchFor } from '../react/theme';
import type { Theme } from '../theme/tokens';
import type { NeuralLayout, NeuralPart, NeuralRole } from './layout';

export interface NeuralSvgProps {
  layout: NeuralLayout;
  theme: Theme;
  /** Draw-in / presenting: only steps below this are shown. */
  reveal?: number;
  /** The clicked neuron (a circle part id): its connections and weights are shown. */
  selected?: string | null;
  /** Makes neurons with details clickable; null = clicked off a neuron. */
  onSelect?: (id: string | null) => void;
  /** Changing this number plays the forward pass once (0 / undefined: still). */
  play?: number;
}

/** Seconds the forward pass spends on each gap between layers. */
export const NEURAL_PASS_SECONDS = 0.9;

/** How long a forward pass of this layout plays, in ms. */
export function neuralPassMs(layout: NeuralLayout): number {
  const slots = layout.parts.reduce((n, p) => (p.kind === 'line' && p.link ? Math.max(n, p.link.gap, p.link.back ?? 0) : n), 0);
  return slots ? Math.round((slots + 0.6) * NEURAL_PASS_SECONDS * 1000) : 0;
}

/** Whether the layout's pass runs backward too (a computational graph with gradients). */
export function neuralHasBackward(layout: NeuralLayout): boolean {
  return layout.parts.some((p) => p.kind === 'line' && p.link?.back !== undefined);
}

const NEURAL_CSS = `
.od-nn-pulse { animation: od-nn-pulse var(--od-nn-d) linear var(--od-nn-delay) both; }
@keyframes od-nn-pulse { 0% { stroke-dashoffset: 0; opacity: 0; } 6% { opacity: 1; } 90% { opacity: 1; } 100% { stroke-dashoffset: calc(-1 * var(--od-nn-len)); opacity: 0; } }
.od-nn-ring { transform-box: fill-box; transform-origin: center; animation: od-nn-ring 0.7s ease-out var(--od-nn-delay) both; }
@keyframes od-nn-ring { 0% { opacity: 0; transform: scale(1); } 25% { opacity: 1; } 100% { opacity: 0; transform: scale(1.7); } }
.od-nn-click { cursor: pointer; }
@media (prefers-reduced-motion: reduce) { .od-nn-pulse, .od-nn-ring { animation: none; opacity: 0; } }
`;

interface Paint {
  fill: string;
  stroke: string;
  text: string;
}

/** Theme colours for a role (light and dark come from the same layout). */
export function neuralPaint(theme: Theme, role: NeuralRole, color?: string): Paint {
  const swatch = swatchFor(theme, color);
  if (swatch && (role === 'input' || role === 'hidden' || role === 'output' || role === 'op')) return { fill: swatch.nodeFill, stroke: swatch.stroke, text: theme.color.text };
  if (swatch && role === 'band') return { fill: swatch.groupFills[0], stroke: 'none', text: theme.color.text };
  switch (role) {
    case 'input':
      return { fill: theme.color.surface, stroke: theme.node.stroke, text: theme.color.text };
    case 'hidden':
      return { fill: theme.palette.blue.nodeFill, stroke: theme.palette.blue.stroke, text: theme.color.text };
    case 'output':
      return { fill: theme.palette.violet.nodeFill, stroke: theme.palette.violet.stroke, text: theme.color.text };
    case 'op':
      return { fill: theme.color.hover, stroke: theme.node.stroke, text: theme.color.text };
    case 'band':
      return { fill: theme.color.hover, stroke: 'none', text: theme.color.text };
    case 'accent':
      return { fill: theme.color.accent, stroke: theme.color.accent, text: theme.color.accent };
    case 'grad':
      return { fill: theme.palette.orange.ink, stroke: theme.palette.orange.ink, text: theme.palette.orange.ink };
    case 'edge':
      return { fill: theme.color.edge, stroke: theme.color.edge, text: theme.color.text };
    case 'muted':
      return { fill: theme.color.textMuted, stroke: theme.color.textMuted, text: theme.color.textMuted };
    default:
      return { fill: theme.color.text, stroke: theme.color.text, text: theme.color.text };
  }
}

/** A neural figure's parts (no outer `<svg>`), like the other diagram renderers. */
export function NeuralSvg({ layout, theme, reveal, selected, onSelect, play }: NeuralSvgProps) {
  const parts = reveal === undefined ? layout.parts : layout.parts.filter((p) => p.step < reveal);
  // Lines under shapes under text, whatever order they were laid out in.
  const order = (p: NeuralPart) => (p.kind === 'line' ? 0 : p.kind === 'rect' || p.kind === 'path' ? 1 : p.kind === 'circle' ? 2 : 3);
  const sorted = [...parts].sort((a, b) => order(a) - order(b));
  const chosen = selected ? parts.find((p) => p.kind === 'circle' && p.id === selected) : undefined;
  const touches = (p: NeuralPart) => p.kind === 'line' && !!p.link && (p.link.from === selected || p.link.to === selected);
  const focus = chosen
    ? (p: NeuralPart): NeuralPart => {
        if (p.kind === 'line' && p.link) return touches(p) ? { ...p, role: 'accent', width: 1.75, opacity: 1 } : { ...p, opacity: 0.07 };
        if (p.kind === 'text' && p.id.startsWith('w')) return { ...p, opacity: 0 };
        if (p.kind === 'circle' && p.id === selected) return { ...p, strong: true };
        return p;
      }
    : (p: NeuralPart) => p;
  const pick = onSelect
    ? (p: NeuralPart) => (p.kind === 'circle' && p.info ? (event: React.MouseEvent) => (event.stopPropagation(), onSelect(p.id === selected ? null : p.id)) : undefined)
    : () => undefined;
  return (
    <g className="od-neural">
      <style>{NEURAL_CSS}</style>
      {onSelect && <rect x={0} y={0} width={layout.width} height={layout.height} fill="transparent" onClick={() => selected && onSelect(null)} />}
      {sorted.map((part) => renderPart(focus(part), theme, pick(part)))}
      {chosen && sorted.filter(touches).map((p) => p.kind === 'line' && weightTag(p, theme))}
      {!!play && <PassAnimation key={play} parts={parts} theme={theme} />}
      {chosen?.kind === 'circle' && chosen.info && <InfoCard part={chosen} layout={layout} theme={theme} />}
    </g>
  );
}

/** A weight written on a lit connection. */
function weightTag(p: Extract<NeuralPart, { kind: 'line' }>, theme: Theme) {
  const t = p.link!.t;
  return (
    <text key={`tag-${p.id}`} x={p.x1 + (p.x2 - p.x1) * t} y={p.y1 + (p.y2 - p.y1) * t + 4} textAnchor="middle" fontFamily={/\d/.test(p.link!.weight) ? theme.font.mono : theme.font.sans} fontSize={11} fontWeight={500} fill={theme.color.accent} stroke={theme.color.canvas} strokeWidth={4} strokeLinejoin="round" style={{ paintOrder: "stroke" }}>
      {p.link!.weight}
    </text>
  );
}

/** The clicked neuron's weights, bias and output, beside it. */
function InfoCard({ part, layout, theme }: { part: Extract<NeuralPart, { kind: 'circle' }>; layout: NeuralLayout; theme: Theme }) {
  const info = part.info!;
  const rows = [info.title, ...info.lines];
  const w = Math.max(...rows.map((r) => r.length)) * 6.8 + 24;
  const h = 30 + info.lines.length * 17;
  // Away from the network's middle, so the card doesn't cover the lit connections.
  const right = part.x >= layout.width / 2;
  const x = right ? part.x + part.r + 12 : part.x - part.r - 12 - w;
  const y = Math.max(4, Math.min(part.y - h / 2, layout.height - h - 4));
  return (
    <g pointerEvents="none">
      <rect x={x} y={y} width={w} height={h} rx={8} fill={theme.color.raised} stroke={theme.color.border} />
      <text x={x + 12} y={y + 20} fontFamily={theme.font.sans} fontSize={12.5} fontWeight={600} fill={theme.color.text}>
        {info.title}
      </text>
      {info.lines.map((line, i) => (
        <text key={i} x={x + 12} y={y + 38 + i * 17} fontFamily={theme.font.mono} fontSize={11.5} fill={theme.color.textMuted}>
          {line}
        </text>
      ))}
    </g>
  );
}

/** Signals travel along each gap's connections in turn; each layer's neurons flash as they arrive. */
function PassAnimation({ parts, theme }: { parts: NeuralPart[]; theme: Theme }) {
  const d = NEURAL_PASS_SECONDS;
  const pulse = (key: string, x1: number, y1: number, x2: number, y2: number, slot: number, color: string) => {
    const len = Math.hypot(x2 - x1, y2 - y1);
    const style = { '--od-nn-d': `${d}s`, '--od-nn-delay': `${(slot - 1) * d}s`, '--od-nn-len': `${len}px` } as React.CSSProperties;
    return <line key={key} className="od-nn-pulse" x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={3} strokeLinecap="round" strokeDasharray={`5 ${len + 10}`} style={style} />;
  };
  return (
    <g pointerEvents="none">
      {parts.map((p) => {
        if (p.kind === 'line' && p.link) {
          const forward = pulse(`pulse-${p.id}`, p.x1, p.y1, p.x2, p.y2, p.link.gap, theme.color.accent);
          // Gradients run the other way, in their own colour.
          const back = p.link.back !== undefined && pulse(`back-${p.id}`, p.x2, p.y2, p.x1, p.y1, p.link.back, theme.palette.orange.ink);
          return [forward, back];
        }
        if (p.kind === 'circle' && p.pulse !== undefined) {
          const style = { '--od-nn-delay': `${Math.max(0, p.pulse * d - 0.1)}s` } as React.CSSProperties;
          return <circle key={`ring-${p.id}`} className="od-nn-ring" cx={p.x} cy={p.y} r={p.r} fill="none" stroke={theme.color.accent} strokeWidth={2} style={style} />;
        }
        return null;
      })}
    </g>
  );
}

function renderPart(p: NeuralPart, theme: Theme, onClick?: (event: React.MouseEvent) => void) {
  const paint = neuralPaint(theme, p.role, p.color);
  const font = (mono?: boolean) => (mono ? theme.font.mono : theme.font.sans);
  switch (p.kind) {
    case 'circle':
      return (
        <g key={p.id} opacity={p.opacity} onClick={onClick} className={onClick ? 'od-nn-click' : undefined}>
          <circle cx={p.x} cy={p.y} r={p.r} fill={paint.fill} stroke={p.strong ? theme.color.accent : paint.stroke} strokeWidth={p.strong ? 2.5 : 1.25} strokeDasharray={p.dashed ? '3 3' : undefined} />
          {p.crossed && <path d={`M${p.x - p.r * 0.6} ${p.y - p.r * 0.6} L${p.x + p.r * 0.6} ${p.y + p.r * 0.6} M${p.x + p.r * 0.6} ${p.y - p.r * 0.6} L${p.x - p.r * 0.6} ${p.y + p.r * 0.6}`} stroke={theme.color.danger} strokeWidth={1.5} />}
          {p.text && (
            <text x={p.x} y={p.y} dy="0.35em" textAnchor="middle" fontFamily={font(/\d/.test(p.text))} fontSize={p.textSize ?? 11} fill={paint.text}>
              {p.text}
            </text>
          )}
        </g>
      );
    case 'line': {
      const head = p.arrow ? arrowHead(p.x1, p.y1, p.x2, p.y2, 7) : undefined;
      return (
        <g key={p.id} opacity={p.opacity}>
          <line x1={p.x1} y1={p.y1} x2={head ? head.base.x : p.x2} y2={head ? head.base.y : p.y2} stroke={paint.stroke} strokeWidth={p.width ?? 1} strokeDasharray={p.dashed ? '5 4' : undefined} />
          {head && <path d={head.d} fill={paint.stroke} />}
        </g>
      );
    }
    case 'rect':
      return (
        <g key={p.id} opacity={p.opacity}>
          <rect x={p.x} y={p.y} width={p.w} height={p.h} rx={p.rx} fill={paint.fill} stroke={p.role === 'band' ? 'none' : paint.stroke} strokeWidth={1.25} />
          {p.text && (
            <text x={p.x + p.w / 2} y={p.y + p.h / 2} dy="0.35em" textAnchor="middle" fontFamily={font(p.mono)} fontSize={p.textSize ?? 13} fontWeight={500} fill={paint.text}>
              {p.text}
            </text>
          )}
        </g>
      );
    case 'path':
      return <path key={p.id} d={p.d} fill="none" stroke={paint.stroke} strokeWidth={p.width ?? 1.25} opacity={p.opacity} />;
    case 'text':
      return (
        <text
          key={p.id}
          x={p.x}
          y={p.y}
          textAnchor={p.anchor}
          fontFamily={font(p.mono)}
          fontSize={p.size}
          fontWeight={p.weight ?? 400}
          fill={paint.text}
          opacity={p.opacity}
          stroke={p.halo ? theme.color.canvas : undefined}
          strokeWidth={p.halo ? 4 : undefined}
          strokeLinejoin={p.halo ? 'round' : undefined}
          style={p.halo ? { paintOrder: "stroke" } : undefined}
        >
          {p.text}
        </text>
      );
  }
}

function arrowHead(x1: number, y1: number, x2: number, y2: number, size: number) {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  const base = { x: x2 - ux * size, y: y2 - uy * size };
  const half = size * 0.55;
  const d = `M${x2} ${y2} L${base.x - uy * half} ${base.y + ux * half} L${base.x + uy * half} ${base.y - ux * half} Z`;
  return { base, d };
}
