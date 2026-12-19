import type { CanvasDocument, CanvasItem, NeuralItem } from '../canvas/model';
import type { Theme } from '../theme/tokens';
import { ACTIVATION_LABEL, formatNumber } from './math';
import { visibleNeurons } from './layout';
import { neuralPaint } from './NeuralSvg';

// Neural pieces: neurons and layers as their own canvas items (not code). A
// layer placed just right of another snaps into line and connects to it, every
// neuron to every neuron, so a network is built by stacking layers. Selected
// pieces turn into an `nn` figure (`piecesToSource`).

/** Neurons drawn per layer before the middle ones fold into ⋮. */
export const PIECE_MAX = 8;
const R = 14;
const PITCH = 38;
const LAYER_W = 132;
const HEAD = 34;
const CAPTION = 46;
/** The gap between snapped layers. */
export const LAYER_GAP = 110;

const NEURON = { pitch: 46, r: 16, sum: 210, sumR: 26, act: 268, actW: 88, out: 420, outR: 18, w: 468 } as const;

/** The size a piece draws at (pieces size themselves; they aren't resized by hand). */
export function pieceSize(item: Pick<NeuralItem, 'piece' | 'size'>): { w: number; h: number } {
  if (item.piece === 'layer') {
    const vis = visibleNeurons(Math.max(1, item.size), PIECE_MAX);
    const slots = vis.indices.length + (vis.gapAfter !== undefined ? 1 : 0);
    return { w: LAYER_W, h: HEAD + slots * PITCH + CAPTION };
  }
  if (item.piece === 'matrix' || item.piece === 'vector') return dataSize(item);
  const vis = visibleNeurons(Math.max(1, item.size), PIECE_MAX);
  const slots = vis.indices.length + (vis.gapAfter !== undefined ? 1 : 0);
  return { w: NEURON.w, h: Math.max(slots * NEURON.pitch, 150) + 56 };
}

// --- Matrices and vectors ------------------------------------------------------

const CELL_W = 48;
const CELL_H = 32;
const DATA_MAX = 8;
const ROW_HEAD = 46;

function slotsOf(n: number): (number | undefined)[] {
  const vis = visibleNeurons(Math.max(1, n), DATA_MAX);
  const out: (number | undefined)[] = [];
  vis.indices.forEach((i, k) => {
    out.push(i);
    if (vis.gapAfter === k) out.push(undefined);
  });
  return out;
}

function dataSize(item: Pick<NeuralItem, 'piece' | 'size' | 'cols'>): { w: number; h: number } {
  const rows = item.piece === 'vector' ? 1 : slotsOf(item.size).length;
  const cols = slotsOf(item.piece === 'vector' ? item.size : (item.cols ?? 1)).length;
  const head = item.piece === 'matrix' ? ROW_HEAD : 0;
  return { w: head + cols * CELL_W + 40, h: 34 + rows * CELL_H + 40 };
}

function cellText(item: NeuralItem, r: number, c: number): string {
  const value = item.piece === 'vector' ? (item.values as number[] | undefined)?.[c] : (item.values as number[][] | undefined)?.[r]?.[c];
  if (value !== undefined) return formatNumber(value);
  return item.piece === 'vector' ? `x${sub(c + 1)}` : `x${sub(r + 1)}${sub(c + 1)}`;
}

function DataSvg({ item, theme }: { item: NeuralItem; theme: Theme }) {
  const { w, h } = pieceSize(item);
  const vector = item.piece === 'vector';
  const rows = vector ? [0] : slotsOf(item.size);
  const cols = slotsOf(vector ? item.size : (item.cols ?? 1));
  const head = vector ? 0 : ROW_HEAD;
  const left = 20 + head;
  const top = 34;
  const innerW = cols.length * CELL_W;
  const innerH = rows.length * CELL_H;
  const paint = neuralPaint(theme, 'input', item.color);
  const bracket = paint.stroke;
  const title = item.name || (vector ? 'Vector' : 'Batch');
  const caption = vector ? `${item.size} values · shape (${item.size},)` : `${item.size} × ${item.cols ?? 1} · ${item.size} ${item.size === 1 ? 'set' : 'sets'} of ${item.cols ?? 1} inputs`;
  return (
    <g>
      <rect x={0.5} y={0.5} width={w - 1} height={h - 1} rx={12} fill={theme.color.canvas} stroke={theme.color.border} strokeDasharray="4 4" />
      <text x={14} y={22} fontFamily={theme.font.sans} fontSize={12.5} fontWeight={600} fill={theme.color.text}>
        {title}
      </text>
      {rows.map((r, ri) => (
        <g key={ri}>
          {!vector && r !== undefined && <rect x={left + 3} y={top + ri * CELL_H + 2} width={innerW - 6} height={CELL_H - 4} rx={5} fill={theme.color.hover} />}
          {!vector && (
            <text x={left - 8} y={top + ri * CELL_H + CELL_H / 2} dy="0.35em" textAnchor="end" fontFamily={theme.font.sans} fontSize={11} fill={theme.color.textMuted}>
              {r === undefined ? '' : `set ${r + 1}`}
            </text>
          )}
          {cols.map((c, ci) => (
            <text key={ci} x={left + ci * CELL_W + CELL_W / 2} y={top + ri * CELL_H + CELL_H / 2} dy="0.35em" textAnchor="middle" fontFamily={theme.font.mono} fontSize={12} fill={r === undefined || c === undefined ? theme.color.textMuted : theme.color.text}>
              {r === undefined ? (c === undefined ? '' : '⋮') : c === undefined ? '⋯' : cellText(item, r, c)}
            </text>
          ))}
        </g>
      ))}
      <path d={`M${left + 6} ${top} H${left} V${top + innerH} H${left + 6}`} fill="none" stroke={bracket} strokeWidth={1.5} />
      <path d={`M${left + innerW - 6} ${top} H${left + innerW} V${top + innerH} H${left + innerW - 6}`} fill="none" stroke={bracket} strokeWidth={1.5} />
      <text x={left + innerW / 2} y={top + innerH + 22} textAnchor="middle" fontFamily={theme.font.sans} fontSize={11} fill={theme.color.textMuted}>
        {caption}
      </text>
    </g>
  );
}

/** A matrix or vector as `nn batch` / `nn set` code (its values, or its shape). */
function dataToSource(item: NeuralItem): string {
  if (item.piece === 'vector') {
    const values = (item.values as number[] | undefined) ?? [];
    const full = Array.from({ length: item.size }, (_, i) => values[i] ?? 0);
    return ['nn set', `title ${item.name || 'One set of inputs'}`, values.length ? `inputs ${full.join(', ')}` : `inputs ${item.size}`, ''].join('\n');
  }
  const cols = item.cols ?? 1;
  const values = item.values as number[][] | undefined;
  if (!values?.length) return ['nn batch', `title ${item.name || 'A batch of inputs'}`, `sets ${item.size} [inputs: ${cols}]`, ''].join('\n');
  const rows = Array.from({ length: item.size }, (_, r) => Array.from({ length: cols }, (_, c) => values[r]?.[c] ?? 0).join(', '));
  return ['nn batch', `title ${item.name || 'A batch of inputs'}`, ...rows.map((r) => `set ${r}`), ''].join('\n');
}

/** A new piece at a point (its centre), sized. */
export function newPiece(id: string, piece: NeuralItem['piece'], role: NeuralItem['role'], at: { x: number; y: number }): NeuralItem {
  const item: NeuralItem = piece === 'matrix' ? { id, type: 'neural', piece, size: 3, cols: 4, x: 0, y: 0, w: 0, h: 0 } : piece === 'vector' ? { id, type: 'neural', piece, size: 4, x: 0, y: 0, w: 0, h: 0 } : piece === 'neuron' ? { id, type: 'neural', piece, size: 3, activation: 'relu', x: 0, y: 0, w: 0, h: 0 } : { id, type: 'neural', piece, role, size: role === 'output' ? 2 : role === 'input' ? 3 : 4, activation: role === 'input' ? undefined : role === 'output' ? 'softmax' : 'relu', x: 0, y: 0, w: 0, h: 0 };
  const { w, h } = pieceSize(item);
  return { ...item, x: Math.round(at.x - w / 2), y: Math.round(at.y - h / 2), w, h };
}

/** Centres of a layer's drawn neurons (canvas units), by neuron index; ⋮ slots skipped. */
export function layerCentres(item: NeuralItem): { index: number; x: number; y: number }[] {
  const vis = visibleNeurons(Math.max(1, item.size), PIECE_MAX);
  return vis.indices.map((index, k) => {
    const slot = vis.gapAfter !== undefined && k > vis.gapAfter ? k + 1 : k;
    return { index, x: item.x + LAYER_W / 2, y: item.y + HEAD + slot * PITCH + PITCH / 2 };
  });
}

const isLayer = (i: CanvasItem): i is NeuralItem => i.type === 'neural' && i.piece === 'layer';

/** Which layer follows which: B follows A when B sits just right of A, overlapping it vertically. */
export function layerChain(items: CanvasItem[]): Map<string, string> {
  const layers = items.filter(isLayer);
  const next = new Map<string, string>();
  for (const a of layers) {
    let best: { id: string; d: number } | undefined;
    for (const b of layers) {
      if (b === a) continue;
      const gap = b.x - (a.x + a.w);
      const overlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (gap < 20 || gap > LAYER_GAP * 2.2 || overlap < Math.min(a.h, b.h) * 0.3) continue;
      if (!best || gap < best.d) best = { id: b.id, d: gap };
    }
    if (best) next.set(a.id, best.id);
  }
  return next;
}

/**
 * After a move: a moved layer that ends up near the slot right after another layer
 * (or right before one) snaps into it, centred on it.
 */
export function snapPieces(doc: CanvasDocument, moved: string[]): CanvasDocument {
  const ids = new Set(moved);
  const layers = doc.items.filter(isLayer);
  const movedLayers = layers.filter((l) => ids.has(l.id));
  if (movedLayers.length !== 1) return doc;
  const piece = movedLayers[0]!;
  let best: { x: number; y: number; d: number } | undefined;
  for (const other of layers) {
    if (other.id === piece.id) continue;
    const cy = other.y + other.h / 2 - piece.h / 2;
    for (const x of [other.x + other.w + LAYER_GAP, other.x - LAYER_GAP - piece.w]) {
      const d = Math.hypot(piece.x - x, piece.y - cy);
      if (d < 90 && (!best || d < best.d)) best = { x, y: cy, d };
    }
  }
  if (!best || (best.x === piece.x && best.y === piece.y)) return doc;
  return { ...doc, items: doc.items.map((i) => (i.id === piece.id ? { ...i, x: Math.round(best!.x), y: Math.round(best!.y) } : i)) };
}

/** Where a new layer goes after `after` (snapped), or undefined. */
export function slotAfter(after: NeuralItem, piece: NeuralItem): { x: number; y: number } {
  return { x: after.x + after.w + LAYER_GAP, y: Math.round(after.y + after.h / 2 - piece.h / 2) };
}

/** The connections between snapped layers, as lines in canvas units. */
export function pieceLinks(items: CanvasItem[]): { key: string; x1: number; y1: number; x2: number; y2: number; dense: number }[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: { key: string; x1: number; y1: number; x2: number; y2: number; dense: number }[] = [];
  for (const [from, to] of layerChain(items)) {
    const a = byId.get(from) as NeuralItem;
    const b = byId.get(to) as NeuralItem;
    const ca = layerCentres(a);
    const cb = layerCentres(b);
    const dense = ca.length * cb.length;
    for (const p of ca) for (const q of cb) out.push({ key: `${from}:${p.index}>${to}:${q.index}`, x1: p.x + R, y1: p.y, x2: q.x - R, y2: q.y, dense });
  }
  return out;
}

const ROLE_TITLE = { input: 'Input layer', hidden: 'Hidden layer', output: 'Output layer' } as const;
const SUB = '₀₁₂₃₄₅₆₇₈₉';
const sub = (n: number) => String(n).replace(/\d/g, (d) => SUB[Number(d)]!);

/** A piece drawn in its own box (0,0 top-left). */
export function PieceSvg({ item, theme }: { item: NeuralItem; theme: Theme }) {
  if (item.piece === 'matrix' || item.piece === 'vector') return <DataSvg item={item} theme={theme} />;
  return item.piece === 'layer' ? <LayerSvg item={item} theme={theme} /> : <NeuronSvg item={item} theme={theme} />;
}

function LayerSvg({ item, theme }: { item: NeuralItem; theme: Theme }) {
  const role = item.role ?? 'hidden';
  const paint = neuralPaint(theme, role, item.color);
  const local = layerCentres({ ...item, x: 0, y: 0 });
  const vis = visibleNeurons(Math.max(1, item.size), PIECE_MAX);
  const { h } = pieceSize(item);
  const unit = role === 'input' ? (item.size === 1 ? 'input' : 'inputs') : item.size === 1 ? 'neuron' : 'neurons';
  const detail = [`${item.size.toLocaleString('en-US')} ${unit}`, role !== 'input' && item.activation && item.activation !== 'linear' ? ACTIVATION_LABEL[item.activation] : undefined].filter(Boolean).join(' · ');
  return (
    <g>
      {/* No fill: the connections to the neighbouring layers run up to the neurons. */}
      <rect x={0.5} y={0.5} width={LAYER_W - 1} height={h - 1} rx={12} fill="none" stroke={theme.color.border} strokeDasharray="4 4" />
      <text x={LAYER_W / 2} y={21} textAnchor="middle" fontFamily={theme.font.sans} fontSize={12.5} fontWeight={600} fill={theme.color.text}>
        {item.name || ROLE_TITLE[role]}
      </text>
      {local.map((c) => (
        <circle key={c.index} cx={c.x} cy={c.y} r={R} fill={paint.fill} stroke={paint.stroke} strokeWidth={1.25} />
      ))}
      {vis.gapAfter !== undefined && (
        <text x={LAYER_W / 2} y={HEAD + (vis.gapAfter + 1) * PITCH + PITCH / 2 + 5} textAnchor="middle" fontFamily={theme.font.sans} fontSize={16} fontWeight={600} fill={theme.color.textMuted}>
          ⋮
        </text>
      )}
      <text x={LAYER_W / 2} y={h - 18} textAnchor="middle" fontFamily={theme.font.sans} fontSize={11.5} fill={theme.color.textMuted}>
        {detail}
      </text>
    </g>
  );
}

function NeuronSvg({ item, theme }: { item: NeuralItem; theme: Theme }) {
  const { h } = pieceSize(item);
  const vis = visibleNeurons(Math.max(1, item.size), PIECE_MAX);
  const slots = vis.indices.length + (vis.gapAfter !== undefined ? 1 : 0);
  const body = h - 56;
  const mid = 40 + body / 2;
  const top = mid - (slots * NEURON.pitch) / 2;
  const input = neuralPaint(theme, 'input', item.color);
  const op = neuralPaint(theme, 'op', item.color);
  const output = neuralPaint(theme, 'output', item.color);
  const edge = theme.color.edge;
  const arrow = (x1: number, y1: number, x2: number, y2: number, key: string) => {
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    const bx = x2 - ux * 7;
    const by = y2 - uy * 7;
    return (
      <g key={key}>
        <line x1={x1} y1={y1} x2={bx} y2={by} stroke={edge} strokeWidth={1} />
        <path d={`M${x2} ${y2} L${bx - uy * 3.8} ${by + ux * 3.8} L${bx + uy * 3.8} ${by - ux * 3.8} Z`} fill={edge} />
      </g>
    );
  };
  const activation = item.activation && item.activation !== 'linear' ? item.activation : undefined;
  const afterSum = NEURON.sum + NEURON.sumR;
  return (
    <g>
      <rect x={0.5} y={0.5} width={NEURON.w - 1} height={h - 1} rx={12} fill={theme.color.canvas} stroke={theme.color.border} strokeDasharray="4 4" />
      <text x={14} y={22} fontFamily={theme.font.sans} fontSize={12.5} fontWeight={600} fill={theme.color.text}>
        {item.name || 'Neuron'}
      </text>
      {vis.indices.map((i, k) => {
        const slot = vis.gapAfter !== undefined && k > vis.gapAfter ? k + 1 : k;
        const cy = top + slot * NEURON.pitch + NEURON.pitch / 2;
        const x0 = 40;
        const dx = NEURON.sum - x0;
        const dy = cy - mid;
        const len = Math.hypot(dx, dy);
        const x2 = NEURON.sum - (dx / len) * NEURON.sumR;
        const y2 = mid + (dy / len) * NEURON.sumR;
        return (
          <g key={i}>
            <circle cx={x0} cy={cy} r={NEURON.r} fill={input.fill} stroke={input.stroke} strokeWidth={1.25} />
            <text x={x0} y={cy} dy="0.35em" textAnchor="middle" fontFamily={theme.font.sans} fontSize={11} fill={theme.color.text}>
              x{sub(i + 1)}
            </text>
            {arrow(x0 + NEURON.r, cy, x2, y2, `a${i}`)}
            <text x={x0 + NEURON.r + (x2 - x0 - NEURON.r) * 0.45} y={cy + (y2 - cy) * 0.45 - 5} textAnchor="middle" fontFamily={theme.font.sans} fontSize={11} fill={theme.color.textMuted} stroke={theme.color.canvas} strokeWidth={4} strokeLinejoin="round" style={{ paintOrder: 'stroke' }}>
              × w{sub(i + 1)}
            </text>
          </g>
        );
      })}
      {vis.gapAfter !== undefined && (
        <text x={40} y={top + (vis.gapAfter + 1) * NEURON.pitch + NEURON.pitch / 2 + 5} textAnchor="middle" fontFamily={theme.font.sans} fontSize={16} fontWeight={600} fill={theme.color.textMuted}>
          ⋮
        </text>
      )}
      <text x={NEURON.sum} y={mid - NEURON.sumR - 30} textAnchor="middle" fontFamily={theme.font.sans} fontSize={11.5} fill={theme.color.text}>
        bias b
      </text>
      {arrow(NEURON.sum, mid - NEURON.sumR - 24, NEURON.sum, mid - NEURON.sumR, 'bias')}
      <circle cx={NEURON.sum} cy={mid} r={NEURON.sumR} fill={op.fill} stroke={op.stroke} strokeWidth={1.25} />
      <text x={NEURON.sum} y={mid} dy="0.35em" textAnchor="middle" fontFamily={theme.font.sans} fontSize={20} fill={theme.color.text}>
        Σ
      </text>
      {activation ? (
        <>
          {arrow(afterSum, mid, NEURON.act + 20, mid, 'z')}
          <rect x={NEURON.act + 20} y={mid - 20} width={NEURON.actW} height={40} rx={8} fill={op.fill} stroke={op.stroke} strokeWidth={1.25} />
          <text x={NEURON.act + 20 + NEURON.actW / 2} y={mid} dy="0.35em" textAnchor="middle" fontFamily={theme.font.sans} fontSize={13} fontWeight={500} fill={theme.color.text}>
            {ACTIVATION_LABEL[activation]}
          </text>
          {arrow(NEURON.act + 20 + NEURON.actW, mid, NEURON.out - NEURON.outR, mid, 'y')}
        </>
      ) : (
        arrow(afterSum, mid, NEURON.out - NEURON.outR, mid, 'y')
      )}
      <circle cx={NEURON.out} cy={mid} r={NEURON.outR} fill={output.fill} stroke={output.stroke} strokeWidth={1.25} />
      <text x={NEURON.out} y={mid} dy="0.35em" textAnchor="middle" fontFamily={theme.font.sans} fontSize={12} fill={theme.color.text}>
        y
      </text>
      <text x={NEURON.out} y={mid + NEURON.outR + 16} textAnchor="middle" fontFamily={theme.font.sans} fontSize={11} fill={theme.color.textMuted}>
        output
      </text>
    </g>
  );
}

/** The connections between snapped layers, drawn in canvas units. */
export function PieceLinks({ items, theme }: { items: CanvasItem[]; theme: Theme }) {
  const links = pieceLinks(items);
  return (
    <g pointerEvents="none">
      {links.map((l) => (
        <line key={l.key} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={theme.color.edge} strokeWidth={0.75} opacity={l.dense > 200 ? 0.2 : l.dense > 60 ? 0.35 : 0.75} />
      ))}
    </g>
  );
}

/**
 * Code for selected pieces: one neuron → `nn neuron`; layers → `nn network` in
 * their order (followed through snaps, then left to right). Undefined when the
 * selection has no pieces or mixes a neuron with layers.
 */
export function piecesToSource(items: CanvasItem[]): string | undefined {
  const all = items.filter((i): i is NeuralItem => i.type === 'neural');
  if (all.length === 1 && (all[0]!.piece === 'matrix' || all[0]!.piece === 'vector')) return dataToSource(all[0]!);
  const pieces = all.filter((p) => p.piece === 'neuron' || p.piece === 'layer');
  if (!pieces.length || pieces.length !== all.length) return undefined;
  const neurons = pieces.filter((p) => p.piece === 'neuron');
  if (neurons.length) {
    if (pieces.length !== 1) return undefined;
    const n = neurons[0]!;
    return ['nn neuron', `title ${n.name || 'One neuron'}`, `inputs ${n.size}`, ...(n.activation && n.activation !== 'linear' ? [`activation ${n.activation}`] : []), ''].join('\n');
  }
  const ordered = [...pieces].sort((a, b) => a.x - b.x);
  const counts = { hidden: 0 };
  const names = new Set<string>();
  const nameOf = (p: NeuralItem, k: number) => {
    let name = p.name || (p.role === 'input' ? 'Inputs' : p.role === 'output' ? 'Output' : `Hidden ${++counts.hidden}`);
    while (names.has(name)) name = `${name} ${k + 1}`;
    names.add(name);
    return name;
  };
  const lines = ['nn network', 'title Neural network'];
  ordered.forEach((p, k) => {
    const name = nameOf(p, k);
    // A network starts with its input layer, whatever the first piece was called.
    const keyword = k === 0 ? 'input' : 'dense';
    const props = [`size: ${p.size}`, ...(keyword === 'dense' && p.activation && p.activation !== 'linear' ? [`activation: ${p.activation}`] : []), ...(p.color ? [`color: ${p.color}`] : [])];
    lines.push(`${keyword} ${name} [${props.join(', ')}]`);
  });
  return lines.join('\n') + '\n';
}
