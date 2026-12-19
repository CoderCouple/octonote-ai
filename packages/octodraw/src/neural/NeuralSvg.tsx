import { swatchFor } from '../react/theme';
import type { Theme } from '../theme/tokens';
import type { NeuralLayout, NeuralPart, NeuralRole } from './layout';

export interface NeuralSvgProps {
  layout: NeuralLayout;
  theme: Theme;
  /** Draw-in / presenting: only steps below this are shown. */
  reveal?: number;
}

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
    case 'edge':
      return { fill: theme.color.edge, stroke: theme.color.edge, text: theme.color.text };
    case 'muted':
      return { fill: theme.color.textMuted, stroke: theme.color.textMuted, text: theme.color.textMuted };
    default:
      return { fill: theme.color.text, stroke: theme.color.text, text: theme.color.text };
  }
}

/** A neural figure's parts (no outer `<svg>`), like the other diagram renderers. */
export function NeuralSvg({ layout, theme, reveal }: NeuralSvgProps) {
  const parts = reveal === undefined ? layout.parts : layout.parts.filter((p) => p.step < reveal);
  // Lines under shapes under text, whatever order they were laid out in.
  const order = (p: NeuralPart) => (p.kind === 'line' ? 0 : p.kind === 'rect' || p.kind === 'path' ? 1 : p.kind === 'circle' ? 2 : 3);
  const sorted = [...parts].sort((a, b) => order(a) - order(b));
  return <g className="od-neural">{sorted.map((part) => renderPart(part, theme))}</g>;
}

function renderPart(p: NeuralPart, theme: Theme) {
  const paint = neuralPaint(theme, p.role, p.color);
  const font = (mono?: boolean) => (mono ? theme.font.mono : theme.font.sans);
  switch (p.kind) {
    case 'circle':
      return (
        <g key={p.id} opacity={p.opacity}>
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
          paintOrder={p.halo ? 'stroke' : undefined}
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
