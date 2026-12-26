import type { CanvasDocument, CanvasItem, NeuralItem } from '../canvas/model';
import type { Theme } from '../theme/tokens';
import { ACTIVATION_LABEL, formatNumber } from './math';
import { visibleNeurons } from './layout';
import { neuralPaint } from './NeuralSvg';
import { SheetSvg, sheetDefaults, sheetSize, type SheetView } from './sheet';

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

const NEURON = { pitch: 46, r: 16, sum: 210, sumR: 26, out: 320, outR: 18, w: 372 } as const;
/** The Activation piece: a plot of the function, z in on the left, a out on the right. */
const ACT = { w: 214, h: 128, plotX: 26, plotY: 34, plotW: 104, plotH: 58, out: 182, outR: 16 } as const;
/** Gap between a neuron and the activation snapped after it. */
const ACT_GAP = 44;

/** The box a piece takes on the canvas: its natural size times its `scale`. */
export function pieceBox(item: Pick<NeuralItem, 'piece' | 'size' | 'cols' | 'outs' | 'activation' | 'scale'>): { w: number; h: number } {
  const { w, h } = pieceSize(item);
  const s = item.scale ?? 1;
  return { w: Math.round(w * s), h: Math.round(h * s) };
}

/** The size a piece draws at before scaling (pieces size themselves from their contents). */
export function pieceSize(item: Pick<NeuralItem, 'piece' | 'size'> & Partial<Pick<NeuralItem, 'cols' | 'outs' | 'activation'>>): { w: number; h: number } {
  if (item.piece === 'sheet') return sheetSize(item);
  if (item.piece === 'layer') {
    const vis = visibleNeurons(Math.max(1, item.size), PIECE_MAX);
    const slots = vis.indices.length + (vis.gapAfter !== undefined ? 1 : 0);
    return { w: LAYER_W, h: HEAD + slots * PITCH + CAPTION };
  }
  if (item.piece === 'matrix' || item.piece === 'vector') return dataSize(item);
  if (item.piece === 'activation') return { w: ACT.w, h: ACT.h };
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
  // Room on the right for the shape in the corner.
  return { w: head + cols * CELL_W + 56, h: 34 + rows * CELL_H + 40 };
}

function cellText(item: NeuralItem, r: number, c: number): string {
  const value = item.piece === 'vector' ? (item.values as (number | null)[] | undefined)?.[c] : (item.values as (number | null)[][] | undefined)?.[r]?.[c];
  if (value !== undefined && value !== null) return formatNumber(value);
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
  const caption = vector ? `${item.size} ${item.size === 1 ? 'value' : 'values'}` : `${item.size} ${item.size === 1 ? 'set' : 'sets'} of ${item.cols ?? 1} inputs`;
  const shape = vector ? `(${item.size},)` : `${item.size}×${item.cols ?? 1}`;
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
            <g key={ci} data-nn-cell={r === undefined || c === undefined ? undefined : `${item.id}|${vector ? 'v' : 'm'}|${r}|${c}`} style={r === undefined || c === undefined ? undefined : { cursor: 'text' }}>
              {r !== undefined && c !== undefined && <rect x={left + ci * CELL_W + 2} y={top + ri * CELL_H + 3} width={CELL_W - 4} height={CELL_H - 6} rx={4} fill="transparent" className="occ-nn-cell" />}
              <text x={left + ci * CELL_W + CELL_W / 2} y={top + ri * CELL_H + CELL_H / 2} dy="0.35em" textAnchor="middle" fontFamily={theme.font.mono} fontSize={12} fill={r === undefined || c === undefined ? theme.color.textMuted : theme.color.text}>
                {r === undefined ? (c === undefined ? '' : '⋮') : c === undefined ? '⋯' : cellText(item, r, c)}
              </text>
            </g>
          ))}
        </g>
      ))}
      <path d={`M${left + 6} ${top} H${left} V${top + innerH} H${left + 6}`} fill="none" stroke={bracket} strokeWidth={1.5} />
      <path d={`M${left + innerW - 6} ${top} H${left + innerW} V${top + innerH} H${left + innerW - 6}`} fill="none" stroke={bracket} strokeWidth={1.5} />
      <text x={left + innerW + 4} y={top + innerH + 4} fontFamily={theme.font.sans} fontSize={10.5} fill={theme.color.textMuted}>
        {shape}
      </text>
      <text x={left + innerW / 2} y={top + innerH + 24} textAnchor="middle" fontFamily={theme.font.sans} fontSize={11} fill={theme.color.textMuted}>
        {caption}
      </text>
    </g>
  );
}

/** A matrix or vector as `nn batch` / `nn set` code (its values, or its shape). */
function dataToSource(item: NeuralItem): string {
  if (item.piece === 'vector') {
    const values = (item.values as (number | null)[] | undefined) ?? [];
    const full = Array.from({ length: item.size }, (_, i) => values[i] ?? 0);
    return ['nn set', `title ${item.name || 'One set of inputs'}`, values.some((v) => v !== null) ? `inputs ${full.join(', ')}` : `inputs ${item.size}`, ''].join('\n');
  }
  const cols = item.cols ?? 1;
  const values = item.values as (number | null)[][] | undefined;
  if (!values?.some((row) => row?.some((v) => v !== null))) return ['nn batch', `title ${item.name || 'A batch of inputs'}`, `sets ${item.size} [inputs: ${cols}]`, ''].join('\n');
  const rows = Array.from({ length: item.size }, (_, r) => Array.from({ length: cols }, (_, c) => values[r]?.[c] ?? 0).join(', '));
  return ['nn batch', `title ${item.name || 'A batch of inputs'}`, ...rows.map((r) => `set ${r}`), ''].join('\n');
}

/** A new piece at a point (its centre), sized. */
export function newPiece(id: string, piece: NeuralItem['piece'], role: NeuralItem['role'], at: { x: number; y: number }): NeuralItem {
  const item: NeuralItem = piece === 'sheet' ? { id, type: 'neural', piece, size: 2, ...sheetDefaults(), x: 0, y: 0, w: 0, h: 0 } : piece === 'matrix' ? { id, type: 'neural', piece, size: 3, cols: 4, x: 0, y: 0, w: 0, h: 0 } : piece === 'vector' ? { id, type: 'neural', piece, size: 4, x: 0, y: 0, w: 0, h: 0 } : piece === 'neuron' ? { id, type: 'neural', piece, size: 3, x: 0, y: 0, w: 0, h: 0 } : piece === 'activation' ? { id, type: 'neural', piece, size: 1, activation: 'relu', x: 0, y: 0, w: 0, h: 0 } : { id, type: 'neural', piece, role, size: role === 'output' ? 2 : role === 'input' ? 3 : 4, activation: role === 'input' ? undefined : role === 'output' ? 'softmax' : 'relu', x: 0, y: 0, w: 0, h: 0 };
  const { w, h } = pieceSize(item);
  return { ...item, x: Math.round(at.x - w / 2), y: Math.round(at.y - h / 2), w, h };
}

/** Centres of a layer's drawn neurons (canvas units), by neuron index; ⋮ slots skipped. */
export function layerCentres(item: NeuralItem): { index: number; x: number; y: number }[] {
  const vis = visibleNeurons(Math.max(1, item.size), PIECE_MAX);
  return vis.indices.map((index, k) => {
    const slot = vis.gapAfter !== undefined && k > vis.gapAfter ? k + 1 : k;
    const s = item.scale ?? 1;
    return { index, x: item.x + (LAYER_W / 2) * s, y: item.y + (HEAD + slot * PITCH + PITCH / 2) * s };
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
  // An activation let go near a neuron's output snaps onto it.
  const acts = doc.items.filter((i): i is NeuralItem => i.type === 'neural' && i.piece === 'activation' && ids.has(i.id));
  if (acts.length === 1 && moved.length === 1) {
    const act = acts[0]!;
    let best: { x: number; y: number; d: number } | undefined;
    for (const n of doc.items) {
      if (n.type !== 'neural' || n.piece !== 'neuron') continue;
      const out = neuronOut(n);
      const slot = { x: n.x + n.w + ACT_GAP, y: Math.round(out.y - ACT.h / 2) };
      const d = Math.hypot(act.x - slot.x, act.y - slot.y);
      if (d < 110 && (!best || d < best.d)) best = { ...slot, d };
    }
    if (!best || (best.x === act.x && best.y === act.y)) return doc;
    return { ...doc, items: doc.items.map((i) => (i.id === act.id ? { ...i, x: Math.round(best!.x), y: best!.y } : i)) };
  }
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

/** Where a neuron's output z leaves it (canvas units). */
export function neuronOut(n: NeuralItem): { x: number; y: number } {
  const { h } = pieceSize(n);
  const s = n.scale ?? 1;
  return { x: n.x + (NEURON.out + NEURON.outR) * s, y: n.y + (40 + (h - 56) / 2) * s };
}

/** Which neuron each activation is snapped onto: just right of it, level with its output. */
export function activationAttachments(items: CanvasItem[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of items) {
    if (a.type !== 'neural' || a.piece !== 'activation') continue;
    for (const n of items) {
      if (n.type !== 'neural' || n.piece !== 'neuron') continue;
      const gap = a.x - (n.x + n.w);
      const dy = a.y + a.h / 2 - neuronOut(n).y;
      if (gap >= 8 && gap <= 160 && Math.abs(dy) < 50) {
        out.set(a.id, n.id);
        break;
      }
    }
  }
  return out;
}

/** Where a new activation goes after a neuron. */
export function activationSlot(n: NeuralItem): { x: number; y: number } {
  return { x: n.x + n.w + ACT_GAP, y: Math.round(neuronOut(n).y - ACT.h / 2) };
}

/** Where a new layer goes after `after` (snapped), or undefined. */
export function slotAfter(after: NeuralItem, piece: NeuralItem): { x: number; y: number } {
  return { x: after.x + after.w + LAYER_GAP, y: Math.round(after.y + after.h / 2 - piece.h / 2) };
}

export interface PieceLink {
  /** `d|A|i|B|j` (part of a full-layer connection) or `e|A|i|B|j` (a single one). */
  key: string;
  from: string;
  i: number;
  to: string;
  j: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** How many connections share the gap (fainter when there are many). */
  dense: number;
  /** An end is marked for dropout. */
  off: boolean;
}

/** Every connection between layers: snapped or linked layers (all to all, minus cut ones), plus single ones. */
export function pieceLinks(items: CanvasItem[]): PieceLink[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: PieceLink[] = [];
  const chain = layerChain(items);
  const centre = (layer: NeuralItem, index: number) => layerCentres(layer).find((c) => c.index === index);
  const push = (kind: 'd' | 'e', a: NeuralItem, i: number, b: NeuralItem, j: number, dense: number) => {
    const p = centre(a, i);
    const q = centre(b, j);
    if (!p || !q) return;
    // Left to right in either direction: leave from the side facing the other layer.
    const dir = q.x >= p.x ? 1 : -1;
    out.push({ key: `${kind}|${a.id}|${i}|${b.id}|${j}`, from: a.id, i, to: b.id, j, x1: p.x + dir * R * (a.scale ?? 1), y1: p.y, x2: q.x - dir * R * (b.scale ?? 1), y2: q.y, dense, off: !!a.dropped?.includes(i) || !!b.dropped?.includes(j) });
  };
  for (const a of items.filter(isLayer)) {
    const targets = new Set([...(a.next ?? []), ...(chain.has(a.id) ? [chain.get(a.id)!] : [])]);
    for (const id of targets) {
      const b = byId.get(id);
      if (!b || !isLayer(b)) continue;
      const cut = new Set((a.cut ?? []).filter((c) => c.startsWith(`${b.id}|`)));
      const ca = layerCentres(a);
      const cb = layerCentres(b);
      for (const p of ca) for (const q of cb) if (!cut.has(`${b.id}|${p.index}|${q.index}`)) push('d', a, p.index, b, q.index, ca.length * cb.length);
    }
    for (const e of a.edges ?? []) {
      const b = byId.get(e.to);
      if (b && isLayer(b) && !targets.has(b.id)) push('e', a, e.from, b, e.at, 1);
      else if (b && isLayer(b) && (a.cut ?? []).includes(`${b.id}|${e.from}|${e.at}`)) push('e', a, e.from, b, e.at, 1);
    }
  }
  return out;
}

/** How many inputs each layer gets: the size of the layer feeding it (snapped or linked). */
export function layerInputs(items: CanvasItem[]): Map<string, number> {
  const chain = layerChain(items);
  const out = new Map<string, number>();
  for (const a of items.filter(isLayer)) {
    const targets = new Set([...(a.next ?? []), ...(chain.has(a.id) ? [chain.get(a.id)!] : [])]);
    for (const id of targets) out.set(id, (out.get(id) ?? 0) + a.size);
  }
  return out;
}

/** Seeded uniform [0, 1) and standard normal samples (mulberry32 + Box–Muller). */
function seededRandom(seed: number): { uniform: () => number; normal: () => number } {
  let a = seed >>> 0 || 1;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 || 1e-9;
  };
  return { uniform, normal: () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform()) };
}

/** Starting weights as the book makes them (0.01 · a normal sample, seeded) and zero biases. */
export function randomParams(inputs: number, neurons: number, seed: number): { weights: number[][]; biases: number[] } {
  const { normal } = seededRandom(seed);
  const n = Math.min(inputs, 2048);
  const m = Math.min(neurons, 2048);
  return { weights: Array.from({ length: n }, () => Array.from({ length: m }, () => Number((0.01 * normal()).toFixed(4)))), biases: Array.from({ length: m }, () => 0) };
}

type Patch = Partial<NeuralItem>;
const patchItems = (doc: CanvasDocument, patches: Map<string, Patch>): CanvasDocument =>
  patches.size ? { ...doc, items: doc.items.map((i) => (patches.has(i.id) ? ({ ...i, ...patches.get(i.id)! } as CanvasItem) : i)) } : doc;

/** Connects layer `from` to layer `to`, all to all (and takes back any connections cut between them). */
export function connectLayers(doc: CanvasDocument, from: string, to: string): CanvasDocument {
  const a = doc.items.find((i) => i.id === from);
  const b = doc.items.find((i) => i.id === to);
  if (!a || !b || !isLayer(a) || !isLayer(b) || a.id === b.id) return doc;
  if (b.next?.includes(a.id)) return doc;
  return patchItems(doc, new Map([[a.id, { next: [...new Set([...(a.next ?? []), b.id])], cut: (a.cut ?? []).filter((c) => !c.startsWith(`${b.id}|`)) }]]));
}

/** Connects neuron `i` of layer `from` to neuron `j` of layer `to` (both layers' ids). */
export function connectNeurons(doc: CanvasDocument, from: string, i: number, to: string, j: number): CanvasDocument {
  const a = doc.items.find((x) => x.id === from);
  const b = doc.items.find((x) => x.id === to);
  if (!a || !b || !isLayer(a) || !isLayer(b) || a.id === b.id) return doc;
  if (pieceLinks(doc.items).some((l) => l.from === from && l.i === i && l.to === to && l.j === j)) return doc;
  const cutKey = `${to}|${i}|${j}`;
  // Re-adding a cut full-layer connection uncuts it; otherwise it's a single connection.
  if (a.cut?.includes(cutKey)) return patchItems(doc, new Map([[a.id, { cut: a.cut.filter((c) => c !== cutKey) }]]));
  return patchItems(doc, new Map([[a.id, { edges: [...(a.edges ?? []), { from: i, to, at: j }] }]]));
}

/** Takes out one connection (by its `PieceLink.key`). */
export function removeLink(doc: CanvasDocument, key: string): CanvasDocument {
  const [kind, from, i, to, j] = key.split('|');
  const a = doc.items.find((x) => x.id === from);
  if (!a || !isLayer(a)) return doc;
  if (kind === 'e') return patchItems(doc, new Map([[a.id, { edges: (a.edges ?? []).filter((e) => !(e.from === Number(i) && e.to === to && e.at === Number(j))) }]]));
  return patchItems(doc, new Map([[a.id, { cut: [...new Set([...(a.cut ?? []), `${to}|${i}|${j}`])] }]]));
}

/** Marks a neuron for dropout, or unmarks it. */
export function toggleDropout(doc: CanvasDocument, id: string, index: number): CanvasDocument {
  const a = doc.items.find((x) => x.id === id);
  if (!a || !isLayer(a)) return doc;
  const dropped = a.dropped?.includes(index) ? a.dropped.filter((d) => d !== index) : [...(a.dropped ?? []), index].sort((x, y) => x - y);
  return patchItems(doc, new Map([[a.id, { dropped: dropped.length ? dropped : undefined }]]));
}

/** Deletes neuron `index` of a layer, renumbering everything that pointed at the neurons after it. */
export function removeNeuron(doc: CanvasDocument, id: string, index: number): CanvasDocument {
  const layer = doc.items.find((x) => x.id === id);
  if (!layer || !isLayer(layer) || layer.size <= 1) return doc;
  const shift = (n: number) => (n > index ? n - 1 : n);
  const patches = new Map<string, Patch>();
  for (const item of doc.items) {
    if (!isLayer(item)) continue;
    const patch: Patch = {};
    if (item.id === id) {
      const size = item.size - 1;
      const box = pieceBox({ piece: 'layer', size, scale: item.scale });
      Object.assign(patch, { size, ...box, y: Math.round(item.y + (item.h - box.h) / 2) });
      if (item.dropped) patch.dropped = item.dropped.filter((d) => d !== index).map(shift);
    }
    const ownSide = item.id === id;
    if (item.edges) patch.edges = item.edges.filter((e) => !(ownSide && e.from === index) && !(e.to === id && e.at === index)).map((e) => ({ ...e, from: ownSide ? shift(e.from) : e.from, at: e.to === id ? shift(e.at) : e.at }));
    if (item.cut)
      patch.cut = item.cut.flatMap((c) => {
        const [to, i, j] = c.split('|') as [string, string, string];
        const from = Number(i);
        const at = Number(j);
        if ((ownSide && from === index) || (to === id && at === index)) return [];
        return [`${to}|${ownSide ? shift(from) : from}|${to === id ? shift(at) : at}`];
      });
    if (Object.keys(patch).length) patches.set(item.id, patch);
  }
  return patchItems(doc, patches);
}

/** Deleting a layer: drop what other layers said about it. */
export function forgetLayers(doc: CanvasDocument, ids: string[]): CanvasDocument {
  const gone = new Set(ids);
  const patches = new Map<string, Patch>();
  for (const item of doc.items) {
    if (!isLayer(item) || gone.has(item.id)) continue;
    if (item.next?.some((n) => gone.has(n)) || item.edges?.some((e) => gone.has(e.to)) || item.cut?.some((c) => gone.has(c.split('|')[0]!)))
      patches.set(item.id, { next: item.next?.filter((n) => !gone.has(n)), edges: item.edges?.filter((e) => !gone.has(e.to)), cut: item.cut?.filter((c) => !gone.has(c.split('|')[0]!)) });
  }
  return patchItems(doc, patches);
}

export const ROLE_TITLE = { input: 'Input layer', hidden: 'Hidden layer', output: 'Output layer' } as const;
const SUB = '₀₁₂₃₄₅₆₇₈₉';
const sub = (n: number) => String(n).replace(/\d/g, (d) => SUB[Number(d)]!);

/** A piece drawn in its own box (0,0 top-left). */
export function PieceSvg(props: { item: NeuralItem; theme: Theme; selectedNeuron?: number; inputs?: number; sheetView?: SheetView; editable?: boolean }) {
  // Everything is drawn at natural size; a resized piece is zoomed as a whole.
  const s = props.item.scale ?? 1;
  return s === 1 ? <PieceBody {...props} /> : <g transform={`scale(${s})`}><PieceBody {...props} /></g>;
}

function PieceBody({ item, theme, selectedNeuron, inputs, sheetView, editable }: { item: NeuralItem; theme: Theme; selectedNeuron?: number; inputs?: number; sheetView?: SheetView; editable?: boolean }) {
  if (item.piece === 'sheet') return <SheetSvg item={item} theme={theme} view={sheetView} editable={editable} />;
  if (item.piece === 'matrix' || item.piece === 'vector') return <DataSvg item={item} theme={theme} />;
  if (item.piece === 'activation') return <ActivationSvg item={item} theme={theme} />;
  if (item.piece !== 'layer') return <NeuronSvg item={item} theme={theme} />;
  return (
    <>
      <LayerSvg item={item} theme={theme} selectedNeuron={selectedNeuron} />
      <ParamsSvg item={item} theme={theme} inputs={inputs} />
    </>
  );
}

function LayerSvg({ item, theme, selectedNeuron }: { item: NeuralItem; theme: Theme; selectedNeuron?: number }) {
  const role = item.role ?? 'hidden';
  const paint = neuralPaint(theme, role, item.color);
  const local = layerCentres({ ...item, x: 0, y: 0, scale: 1 });
  const vis = visibleNeurons(Math.max(1, item.size), PIECE_MAX);
  const { h } = pieceSize(item);
  const unit = role === 'input' ? (item.size === 1 ? 'input' : 'inputs') : item.size === 1 ? 'neuron' : 'neurons';
  const detail = [`${item.size.toLocaleString('en-US')} ${unit}`, role !== 'input' && item.activation && item.activation !== 'linear' ? ACTIVATION_LABEL[item.activation] : undefined].filter(Boolean).join(' · ');
  return (
    <g>
      {/* No fill: the connections to the neighbouring layers run up to the neurons. */}
      <rect x={0.5} y={0.5} width={LAYER_W - 1} height={h - 1} rx={12} fill="none" stroke={theme.color.border} strokeDasharray="4 4" />
      {/* The border is a handle: drag from it to another layer to connect the whole layer. */}
      <rect data-nn-port={item.id} x={0.5} y={0.5} width={LAYER_W - 1} height={h - 1} rx={12} fill="none" stroke="transparent" strokeWidth={12} style={{ cursor: 'crosshair' }} />
      <text x={LAYER_W / 2} y={21} textAnchor="middle" fontFamily={theme.font.sans} fontSize={12.5} fontWeight={600} fill={theme.color.text}>
        {item.name || ROLE_TITLE[role]}
      </text>
      {local.map((c) => {
        const off = item.dropped?.includes(c.index);
        const chosen = selectedNeuron === c.index;
        return (
          <g key={c.index} data-neuron={`${item.id}|${c.index}`} style={{ cursor: 'pointer' }} opacity={off ? 0.55 : undefined}>
            {chosen && <circle cx={c.x} cy={c.y} r={R + 4} fill="none" stroke={theme.color.accent} strokeWidth={2} />}
            <circle cx={c.x} cy={c.y} r={R} fill={paint.fill} stroke={paint.stroke} strokeWidth={1.25} strokeDasharray={off ? '3 3' : undefined} />
            {off && <path d={`M${c.x - 8} ${c.y - 8} L${c.x + 8} ${c.y + 8} M${c.x + 8} ${c.y - 8} L${c.x - 8} ${c.y + 8}`} stroke={theme.color.danger} strokeWidth={1.5} />}
          </g>
        );
      })}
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

// --- A layer's parameters, drawn under it --------------------------------------

const P = { cell: 38, row: 22, max: 4, font: 10 } as const;

/** Compact matrix: first and last rows / columns around ⋮ / ⋯, its shape at the bottom-right corner. Cells with a `cellKey` can be clicked to type a value. */
function MiniMatrix({ x, y, rows, cols, cell, theme, color, width = P.cell, cellKey }: { x: number; y: number; rows: number; cols: number; cell: (r: number, c: number) => string; theme: Theme; color: string; width?: number; cellKey?: (r: number, c: number) => string }) {
  const pick = (n: number) => {
    const vis = visibleNeurons(Math.max(1, n), P.max);
    const out: (number | undefined)[] = [];
    vis.indices.forEach((i, k) => {
      out.push(i);
      if (vis.gapAfter === k) out.push(undefined);
    });
    return out;
  };
  const rs = pick(rows);
  const cs = pick(cols);
  const w = cs.length * width;
  const h = rs.length * P.row;
  return (
    <g>
      {rs.map((r, ri) =>
        cs.map((c, ci) => {
          const gap = r === undefined || c === undefined;
          const key = !gap && cellKey ? cellKey(r!, c!) : undefined;
          return (
            <g key={`${ri}:${ci}`} data-nn-cell={key} style={key ? { cursor: 'text' } : undefined} pointerEvents={key ? 'all' : 'none'}>
              {key && <rect x={x + ci * width + 1} y={y + ri * P.row + 1} width={width - 2} height={P.row - 2} rx={3} fill="transparent" className="occ-nn-cell" />}
              <text x={x + ci * width + width / 2} y={y + ri * P.row + P.row / 2} dy="0.35em" textAnchor="middle" fontFamily={theme.font.mono} fontSize={P.font} fill={gap ? theme.color.textMuted : theme.color.text}>
                {r === undefined ? (c === undefined ? '' : '⋮') : c === undefined ? '⋯' : cell(r, c)}
              </text>
            </g>
          );
        }),
      )}
      <path d={`M${x + 4} ${y} H${x} V${y + h} H${x + 4}`} fill="none" stroke={color} strokeWidth={1.25} pointerEvents="none" />
      <path d={`M${x + w - 4} ${y} H${x + w} V${y + h} H${x + w - 4}`} fill="none" stroke={color} strokeWidth={1.25} pointerEvents="none" />
      <text x={x + w + 3} y={y + h + 3} fontFamily={theme.font.sans} fontSize={9.5} fill={theme.color.textMuted} pointerEvents="none">
        {rows}×{cols}
      </text>
    </g>
  );
}

/** Numbers need wider cells than symbols. */
const WIDE = 48;
const miniSize = (rows: number, cols: number, width: number = P.cell) => {
  const slots = (n: number) => {
    const vis = visibleNeurons(Math.max(1, n), P.max);
    return vis.indices.length + (vis.gapAfter !== undefined ? 1 : 0);
  };
  return { w: slots(cols) * width, h: slots(rows) * P.row };
};

const num = (v: number | null | undefined) => (v === null || v === undefined ? undefined : formatNumber(v));

/** The box a piece draws in, including a layer's parameters under it (for export bounds). */
export function pieceBounds(item: NeuralItem, inputs?: number): { x: number; y: number; w: number; h: number } {
  if (item.piece !== 'layer') return item;
  if (item.params === false) return { ...item, h: item.h + 34 * (item.scale ?? 1) };
  const s = item.scale ?? 1;
  const extra = s * (item.role === 'input' ? 34 + miniSize(1, item.size).h : inputs ? 34 + miniSize(inputs, item.size).h + 30 + miniSize(1, item.size).h + 6 : 24);
  const w = s * Math.max(LAYER_W, item.role === 'input' ? miniSize(1, item.size).w : inputs ? miniSize(inputs, item.size, item.weights ? WIDE : P.cell).w + 30 : 220);
  return { x: item.x + (LAYER_W / 2) * s - w / 2, y: item.y, w, h: item.h + extra };
}

/** W and b under a hidden or output layer (book shapes: W is inputs × neurons, b is 1 × neurons; Wᵀ when transposed); x under an input layer. Minimized to one line when `params` is false. */
function ParamsSvg({ item, theme, inputs }: { item: NeuralItem; theme: Theme; inputs?: number }) {
  const { h } = pieceSize(item);
  const cx = LAYER_W / 2;
  const paint = neuralPaint(theme, item.role ?? 'hidden', item.color);
  const input = item.role === 'input';
  const t = !!item.transposed;
  const wName = t ? 'Wᵀ' : 'W';
  const summary = input ? `x (1, ${item.size})` : inputs ? `${wName} (${t ? item.size : inputs}, ${t ? inputs : item.size}) · b (1, ${item.size})` : 'W and b';
  // The header toggles: ▾ open, ▸ minimized.
  /** A small triangle: down when open, right when minimized. */
  const arrow = (x: number, y: number, open: boolean) => <path d={open ? `M${x - 4} ${y - 2.5} L${x + 4} ${y - 2.5} L${x} ${y + 2.5} Z` : `M${x - 2.5} ${y - 4} L${x + 2.5} ${y} L${x - 2.5} ${y + 4} Z`} fill={theme.color.textMuted} />;
  const header = (y: number, text: string) => (
    <g data-nn-params={item.id} style={{ cursor: 'pointer' }} pointerEvents="all">
      <rect x={cx - 70} y={y - 13} width={140} height={18} fill="transparent" />
      {arrow(cx - text.length * 3.6 - 9, y - 4, true)}
      <text x={cx} y={y} textAnchor="middle" fontFamily={theme.font.sans} fontSize={11.5} fontWeight={500} fill={theme.color.textMuted}>
        {text}
      </text>
    </g>
  );
  if (item.params === false) {
    const w = Math.max(90, summary.length * 6.2 + 26);
    return (
      <g data-nn-params={item.id} style={{ cursor: 'pointer' }}>
        <rect x={cx - w / 2} y={h + 8} width={w} height={22} rx={11} fill={theme.color.hover} stroke={theme.color.border} />
        {arrow(cx - w / 2 + 13, h + 19, false)}
        <text x={cx + 6} y={h + 23} textAnchor="middle" fontFamily={theme.font.sans} fontSize={11} fill={theme.color.textMuted}>
          {summary}
        </text>
      </g>
    );
  }
  if (input) {
    const values = item.values as (number | null)[] | undefined;
    const s = miniSize(1, item.size, values ? WIDE : P.cell);
    return (
      <g>
        {header(h + 20, 'x')}
        <MiniMatrix x={cx - s.w / 2} y={h + 28} rows={1} cols={item.size} width={values ? WIDE : P.cell} cell={(_, c) => num(values?.[c]) ?? `x${sub(c + 1)}`} cellKey={(_, c) => `${item.id}|x|0|${c}`} theme={theme} color={paint.stroke} />
      </g>
    );
  }
  if (!inputs) return <g pointerEvents="none"><text x={cx} y={h + 18} textAnchor="middle" fontFamily={theme.font.sans} fontSize={11} fill={theme.color.textMuted}>connect a layer before it to get W and b</text></g>;
  const wWidth = item.weights ? WIDE : P.cell;
  const bWidth = item.biases ? WIDE : P.cell;
  const rows = t ? item.size : inputs;
  const cols = t ? inputs : item.size;
  const W = miniSize(rows, cols, wWidth);
  const B = miniSize(1, item.size, bWidth);
  const wTop = h + 28;
  const bTop = wTop + W.h + 30;
  // Stored input-major (weights[input][neuron]); transposed only on screen.
  const at = (r: number, c: number) => (t ? [c, r] : [r, c]) as [number, number];
  return (
    <g>
      {header(h + 20, wName)}
      <MiniMatrix x={cx - W.w / 2} y={wTop} rows={rows} cols={cols} width={wWidth} theme={theme} color={paint.stroke}
        cell={(r, c) => { const [i, j] = at(r, c); return num(item.weights?.[i]?.[j]) ?? `w${sub(i + 1)}${sub(j + 1)}`; }}
        cellKey={(r, c) => { const [i, j] = at(r, c); return `${item.id}|W|${i}|${j}`; }} />
      <text x={cx} y={bTop - 8} textAnchor="middle" fontFamily={theme.font.sans} fontSize={11} fill={theme.color.textMuted} pointerEvents="none">b</text>
      <MiniMatrix x={cx - B.w / 2} y={bTop} rows={1} cols={item.size} width={bWidth} theme={theme} color={paint.stroke} cell={(_, c) => num(item.biases?.[c]) ?? `b${sub(c + 1)}`} cellKey={(_, c) => `${item.id}|b|0|${c}`} />
    </g>
  );
}

/** Sets one typed value (undefined clears it back to its symbol). `key` is a cell's `data-nn-cell`. */
export function setCell(doc: CanvasDocument, key: string, value: number | undefined): CanvasDocument {
  const [id, kind, r, c] = key.split('|') as [string, string, string, string];
  const item = doc.items.find((i) => i.id === id);
  if (!item || item.type !== 'neural') return doc;
  const row = Number(r);
  const col = Number(c);
  const v = value ?? null;
  const put = (list: (number | null)[] | undefined, at: number) => {
    const next = [...(list ?? [])];
    while (next.length <= at) next.push(null);
    next[at] = v;
    return next;
  };
  let patch: Partial<NeuralItem>;
  if (kind === 'W') {
    const weights = (item.weights ?? []).map((w) => [...w]);
    while (weights.length <= row) weights.push([]);
    weights[row] = put(weights[row], col);
    patch = { weights };
  } else if (kind === 'b') patch = { biases: put(item.biases, col) };
  else if (kind === 'x' || kind === 'v') patch = { values: put(item.values as (number | null)[] | undefined, col) };
  else {
    const values = ((item.values as (number | null)[][] | undefined) ?? []).map((w) => [...w]);
    while (values.length <= row) values.push([]);
    values[row] = put(values[row], col);
    patch = { values };
  }
  return { ...doc, items: doc.items.map((i) => (i.id === id ? ({ ...i, ...patch } as CanvasItem) : i)) };
}

/** A cell's current value, for its editor. */
export function cellValue(doc: CanvasDocument, key: string): number | undefined {
  const [id, kind, r, c] = key.split('|') as [string, string, string, string];
  const item = doc.items.find((i) => i.id === id);
  if (!item || item.type !== 'neural') return undefined;
  const v = kind === 'W' ? item.weights?.[Number(r)]?.[Number(c)] : kind === 'b' ? item.biases?.[Number(c)] : kind === 'x' || kind === 'v' ? (item.values as (number | null)[] | undefined)?.[Number(c)] : (item.values as (number | null)[][] | undefined)?.[Number(r)]?.[Number(c)];
  return v ?? undefined;
}

/** A matrix piece flipped: rows become columns (values too). */
export function transposeMatrix(item: NeuralItem): Partial<NeuralItem> {
  const cols = item.cols ?? 1;
  const values = item.values as (number | null)[][] | undefined;
  const flipped = values ? Array.from({ length: cols }, (_, c) => Array.from({ length: item.size }, (_, r) => values[r]?.[c] ?? null)) : undefined;
  const next = { size: cols, cols: item.size, values: flipped };
  return { ...next, ...pieceBox({ ...item, ...next }) };
}

/** Ways to fill a matrix or vector, named after the NumPy call that makes them. */
export const FILLS = [
  ['zeros', 'np.zeros', 'All 0'],
  ['ones', 'np.ones', 'All 1'],
  ['arange', 'np.arange', '0, 1, 2, … in reading order'],
  ['integers', 'np.random.randint(0, 10)', 'Random whole numbers 0–9'],
  ['rand', 'np.random.rand', 'Uniform random in [0, 1)'],
  ['randn', 'np.random.randn', 'Normal random, mean 0, std 1'],
  ['eye', 'np.eye', '1 on the diagonal, 0 elsewhere (matrices)'],
] as const;
export type Fill = (typeof FILLS)[number][0];

const FILL_MAX = 2048;

/** A matrix's or vector's values filled by `fill` (random ones seeded, rounded to 2 places so they fit a cell). */
export function fillPiece(item: NeuralItem, fill: Fill, seed: number): Partial<NeuralItem> {
  const { uniform, normal } = seededRandom(seed);
  const rows = item.piece === 'vector' ? 1 : Math.min(item.size, FILL_MAX);
  const cols = Math.min(item.piece === 'vector' ? item.size : (item.cols ?? 1), FILL_MAX);
  const round = (n: number) => Math.round(n * 100) / 100 || 0;
  const value = (r: number, c: number): number => {
    switch (fill) {
      case 'zeros': return 0;
      case 'ones': return 1;
      case 'arange': return r * cols + c;
      case 'integers': return Math.floor(uniform() * 10);
      case 'rand': return round(uniform());
      case 'randn': return round(normal());
      case 'eye': return r === c ? 1 : 0;
    }
  };
  const grid = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => value(r, c)));
  return { values: item.piece === 'vector' ? grid[0]! : grid };
}

/** A 1×n or n×1 matrix with the size-1 axis taken out: a vector of shape (n,) (np.squeeze). Undefined when no axis is 1. */
export function squeezePiece(item: NeuralItem): Partial<NeuralItem> | undefined {
  if (item.piece !== 'matrix') return undefined;
  const rows = item.size;
  const cols = item.cols ?? 1;
  if (rows !== 1 && cols !== 1) return undefined;
  const values = item.values as (number | null)[][] | undefined;
  const flat = values ? (rows === 1 ? Array.from({ length: cols }, (_, c) => values[0]?.[c] ?? null) : Array.from({ length: rows }, (_, r) => values[r]?.[0] ?? null)) : undefined;
  const next: Partial<NeuralItem> = { piece: 'vector', size: rows === 1 ? cols : rows, cols: undefined, values: flat };
  return { ...next, ...pieceBox({ ...item, ...next } as NeuralItem) };
}

/** A vector of shape (n,) given a new axis of size 1: a 1×n row (`v[None, :]`, axis 0) or an n×1 column (`v[:, None]`, axis 1). */
export function unsqueezePiece(item: NeuralItem, axis: 0 | 1): Partial<NeuralItem> | undefined {
  if (item.piece !== 'vector') return undefined;
  const values = item.values as (number | null)[] | undefined;
  const n = item.size;
  const next: Partial<NeuralItem> =
    axis === 0
      ? { piece: 'matrix', size: 1, cols: n, values: values ? [Array.from({ length: n }, (_, c) => values[c] ?? null)] : undefined }
      : { piece: 'matrix', size: n, cols: 1, values: values ? Array.from({ length: n }, (_, r) => [values[r] ?? null]) : undefined };
  return { ...next, ...pieceBox({ ...item, ...next } as NeuralItem) };
}

/** Samples of an activation over [-3, 3], for its little plot (softmax drawn as sigmoid: it needs a vector). */
function curve(fn: string | undefined): [number, number][] {
  const f = (z: number) => {
    switch (fn) {
      case 'step':
        return z > 0 ? 1 : 0;
      case 'sigmoid':
      case 'softmax':
        return 1 / (1 + Math.exp(-z));
      case 'tanh':
        return Math.tanh(z);
      case 'leaky-relu':
        return z > 0 ? z : 0.1 * z;
      case 'linear':
        return z;
      default:
        return Math.max(0, z);
    }
  };
  return Array.from({ length: 61 }, (_, k) => {
    const z = -3 + k * 0.1;
    return [z, f(z)];
  });
}

function ActivationSvg({ item, theme }: { item: NeuralItem; theme: Theme }) {
  const fn = item.activation ?? 'relu';
  const pts = curve(fn);
  const ys = pts.map((p) => p[1]);
  const lo = Math.min(...ys, 0);
  const hi = Math.max(...ys, 1);
  const px = (z: number) => ACT.plotX + ((z + 3) / 6) * ACT.plotW;
  const py = (v: number) => ACT.plotY + ACT.plotH - ((v - lo) / (hi - lo || 1)) * ACT.plotH;
  const op = neuralPaint(theme, 'op', item.color);
  const out = neuralPaint(theme, 'output', item.color);
  const mid = ACT.h / 2;
  const d = pts.map(([z, v], k) => `${k ? 'L' : 'M'}${px(z).toFixed(1)} ${py(v).toFixed(1)}`).join(' ');
  return (
    <g>
      <rect x={0.5} y={0.5} width={ACT.w - 1} height={ACT.h - 1} rx={12} fill={theme.color.canvas} stroke={theme.color.border} strokeDasharray="4 4" />
      <text x={14} y={22} fontFamily={theme.font.sans} fontSize={12.5} fontWeight={600} fill={theme.color.text}>
        {ACTIVATION_LABEL[fn as keyof typeof ACTIVATION_LABEL] ?? fn}
      </text>
      <rect x={ACT.plotX - 6} y={ACT.plotY - 6} width={ACT.plotW + 12} height={ACT.plotH + 12} rx={8} fill={op.fill} stroke={op.stroke} strokeWidth={1.25} />
      <line x1={ACT.plotX} y1={py(0)} x2={ACT.plotX + ACT.plotW} y2={py(0)} stroke={theme.color.textSubtle} strokeWidth={0.75} />
      <line x1={px(0)} y1={ACT.plotY} x2={px(0)} y2={ACT.plotY + ACT.plotH} stroke={theme.color.textSubtle} strokeWidth={0.75} />
      <path d={d} fill="none" stroke={theme.color.accent} strokeWidth={1.75} strokeLinejoin="round" />
      <text x={ACT.plotX + ACT.plotW / 2} y={ACT.h - 14} textAnchor="middle" fontFamily={theme.font.sans} fontSize={11} fill={theme.color.textMuted}>
        a = {fn === 'softmax' ? 'softmax(z)' : `${ACTIVATION_LABEL[fn as keyof typeof ACTIVATION_LABEL] ?? fn}(z)`}
      </text>
      <line x1={ACT.plotX + ACT.plotW + 6} y1={mid} x2={ACT.out - ACT.outR - 7} y2={mid} stroke={theme.color.edge} strokeWidth={1} />
      <path d={`M${ACT.out - ACT.outR} ${mid} L${ACT.out - ACT.outR - 7} ${mid - 3.8} L${ACT.out - ACT.outR - 7} ${mid + 3.8} Z`} fill={theme.color.edge} />
      <circle cx={ACT.out} cy={mid} r={ACT.outR} fill={out.fill} stroke={out.stroke} strokeWidth={1.25} />
      <text x={ACT.out} y={mid} dy="0.35em" textAnchor="middle" fontFamily={theme.font.sans} fontSize={12} fill={theme.color.text}>
        a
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
      {arrow(afterSum, mid, NEURON.out - NEURON.outR, mid, 'z')}
      <circle cx={NEURON.out} cy={mid} r={NEURON.outR} fill={output.fill} stroke={output.stroke} strokeWidth={1.25} />
      <text x={NEURON.out} y={mid} dy="0.35em" textAnchor="middle" fontFamily={theme.font.sans} fontSize={12} fill={theme.color.text}>
        z
      </text>
      <text x={NEURON.out} y={mid + NEURON.outR + 16} textAnchor="middle" fontFamily={theme.font.sans} fontSize={11} fill={theme.color.textMuted}>
        z = Σ wx + b
      </text>
    </g>
  );
}

/** The connections between layers, drawn in canvas units; each one can be clicked. */
export function PieceLinks({ items, theme, selected, interactive }: { items: CanvasItem[]; theme: Theme; selected?: string | null; interactive?: boolean }) {
  const links = pieceLinks(items);
  const byId = new Map(items.map((i) => [i.id, i]));
  return (
    <g>
      {[...activationAttachments(items)].map(([actId, neuronId]) => {
        const a = byId.get(actId) as NeuralItem;
        const p = neuronOut(byId.get(neuronId) as NeuralItem);
        const x2 = a.x + ACT.plotX - 6;
        const y2 = a.y + a.h / 2;
        return (
          <g key={`act:${actId}`} pointerEvents="none">
            <path d={`M${p.x} ${p.y} C${p.x + 24} ${p.y} ${x2 - 24} ${y2} ${x2 - 7} ${y2}`} fill="none" stroke={theme.color.edge} strokeWidth={1} />
            <path d={`M${x2} ${y2} L${x2 - 7} ${y2 - 3.8} L${x2 - 7} ${y2 + 3.8} Z`} fill={theme.color.edge} />
            <text x={(p.x + x2) / 2} y={(p.y + y2) / 2 - 6} textAnchor="middle" fontFamily={theme.font.sans} fontSize={11} fill={theme.color.textMuted}>
              z
            </text>
          </g>
        );
      })}
      {links.map((l) => {
        const lit = selected === l.key;
        const base = l.dense > 200 ? 0.2 : l.dense > 60 ? 0.35 : 0.75;
        return (
          <g key={l.key}>
            <line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={lit ? theme.color.accent : theme.color.edge} strokeWidth={lit ? 2 : l.key.startsWith('e|') ? 1.1 : 0.75} strokeDasharray={l.off ? '4 4' : undefined} opacity={lit ? 1 : l.off ? 0.18 : base} pointerEvents="none" />
            {interactive && <line data-nn-link={l.key} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke="transparent" strokeWidth={7} pointerEvents="stroke" style={{ cursor: 'pointer' }} />}
          </g>
        );
      })}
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
  const neurons = all.filter((p) => p.piece === 'neuron');
  if (neurons.length) {
    // One neuron, with the activation snapped onto it if that's selected too.
    const acts = all.filter((p) => p.piece === 'activation');
    if (neurons.length !== 1 || acts.length > 1 || all.length !== neurons.length + acts.length) return undefined;
    const n = neurons[0]!;
    const act = acts[0] && activationAttachments(all).get(acts[0].id) === n.id ? acts[0].activation : undefined;
    return ['nn neuron', `title ${n.name || 'One neuron'}`, `inputs ${n.size}`, ...(act && act !== 'linear' ? [`activation ${act}`] : []), ''].join('\n');
  }
  const pieces = all.filter((p) => p.piece === 'layer');
  if (!pieces.length || pieces.length !== all.length) return undefined;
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
    const xs = p.values as (number | null)[] | undefined;
    const props = [`size: ${p.size}`, ...(keyword === 'input' && xs?.some((v) => v !== null) ? [`values: ${Array.from({ length: p.size }, (_, i) => xs[i] ?? 0).join(' ')}`] : []), ...(keyword === 'dense' && p.activation && p.activation !== 'linear' ? [`activation: ${p.activation}`] : []), ...(p.color ? [`color: ${p.color}`] : [])];
    lines.push(`${keyword} ${name} [${props.join(', ')}]`);
    // Typed or random parameters go along (untyped cells as 0), W written as the book shapes it.
    if (keyword === 'dense' && k > 0) {
      const inputs = ordered[k - 1]!.size;
      if (p.weights?.some((row) => row?.some((v) => v !== null))) {
        lines.push(`weights ${name}:`);
        for (let i = 0; i < inputs; i++) lines.push(`  ${Array.from({ length: p.size }, (_, j) => p.weights![i]?.[j] ?? 0).join(', ')}`);
      }
      if (p.biases?.some((v) => v !== null)) lines.push(`biases ${name}: ${Array.from({ length: p.size }, (_, j) => p.biases![j] ?? 0).join(', ')}`);
    }
    // Neurons marked by hand become the layer's dropout rate.
    if (p.dropped?.length && keyword === 'dense') lines.push(`dropout ${name} [rate: ${Number((p.dropped.length / p.size).toFixed(2))}]`);
  });
  return lines.join('\n') + '\n';
}
