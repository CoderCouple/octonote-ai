import { estimateTextWidth, type TextMeasurer } from '../layout/layout';
import { evaluateGraph, OP_SYMBOL } from './autograd';
import { ACTIVATION_LABEL, activate, formatNumber, weightedSum } from './math';
import type { NeuralBatch, NeuralCompute, NeuralDoc, NeuralLayer, NeuralNetwork, NeuralNeuron, NeuralSet, NeuralSettings } from './model';

// Pure layout: neural code → positioned primitives with colour *roles*; the
// renderer turns roles into theme colours, so light/dark never re-lays out.

/** What a part is painted as. Neurons by layer role; the rest structural. */
export type NeuralRole = 'input' | 'hidden' | 'output' | 'op' | 'edge' | 'accent' | 'text' | 'muted' | 'band' | 'grad';

interface PartBase {
  id: string;
  /** Draw-in / presenting step this part appears at (0 first). */
  step: number;
  role: NeuralRole;
  /** Palette name or CSS colour overriding the role. */
  color?: string;
  opacity?: number;
}

export type NeuralPart =
  | (PartBase & { kind: 'circle'; x: number; y: number; r: number; text?: string; textSize?: number; dashed?: boolean; crossed?: boolean; strong?: boolean; info?: NeuronInfo; pulse?: number })
  | (PartBase & { kind: 'line'; x1: number; y1: number; x2: number; y2: number; width?: number; dashed?: boolean; arrow?: boolean; link?: EdgeLink })
  | (PartBase & { kind: 'text'; x: number; y: number; text: string; size: number; weight?: number; anchor: 'start' | 'middle' | 'end'; mono?: boolean; halo?: boolean })
  | (PartBase & { kind: 'rect'; x: number; y: number; w: number; h: number; rx: number; text?: string; textSize?: number; mono?: boolean; outline?: boolean })
  | (PartBase & { kind: 'path'; d: string; width?: number });

/** What clicking a neuron of a network or layer shows. */
export interface NeuronInfo {
  /** e.g. "Hidden 1 · neuron 2". */
  title: string;
  /** Its incoming weights, one line each ("x₁ × 0.2"), then bias and output when known. */
  lines: string[];
}

/** An edge between two neurons (part ids) and its weight as written ("0.2" or "w₂₁"). */
export interface EdgeLink {
  from: string;
  to: string;
  weight: string;
  /** Where along the edge (0–1) its weight label sits. */
  t: number;
  /** Forward-pass slot (1 first) when a signal runs along it. */
  gap: number;
  /** Backward-pass slot, after every forward slot, when a gradient runs back along it. */
  back?: number;
}

export interface NeuralLayout {
  width: number;
  height: number;
  parts: NeuralPart[];
  /** Number of steps (draw-in reveals one at a time). */
  steps: number;
}

export interface NeuralLayoutOptions {
  measureText?: TextMeasurer;
  /** Picks which neurons dropout switches off (each forward pass a new one); fixed spread without it. */
  seed?: number;
  padding?: number;
}

const PAD = 16;
const SIZE = { label: 13, caption: 13, small: 11, value: 12 } as const;

type Builder = {
  parts: NeuralPart[];
  add: (part: NeuralPart) => void;
  width: (text: string, size: number, weight?: number) => number;
};

export function layoutNeural(doc: NeuralDoc, options: NeuralLayoutOptions = {}): NeuralLayout {
  const measure = options.measureText ?? estimateTextWidth;
  const parts: NeuralPart[] = [];
  const b: Builder = { parts, add: (p) => parts.push(p), width: (text, size, weight = 400) => measure(text, { size, weight }) };
  const body = doc.body;
  if (!body) return finish(b, measure, options.padding);
  if (body.component === 'neuron') layoutNeuron(b, body, doc.settings);
  else if (body.component === 'set') layoutSet(b, body);
  else if (body.component === 'batch') layoutBatch(b, body, doc.settings);
  else if (body.component === 'compute') layoutCompute(b, body, doc.settings);
  else layoutNetwork(b, body, doc.settings, options.seed);
  return finish(b, measure, options.padding);
}

// --- Network and layer -------------------------------------------------------

const R = 14;
const PITCH_PLAIN = 2 * R + 10;
/** Neurons sit further apart when weights are written on the edges. */
const PITCH_WEIGHTS = 2 * R + 26;

/** Which neurons are drawn: all of them, or the first and last few around a ⋮. */
export function visibleNeurons(size: number, max: number): { indices: number[]; gapAfter?: number } {
  if (size <= max) return { indices: Array.from({ length: size }, (_, i) => i) };
  const head = Math.ceil((max - 1) / 2);
  const tail = max - 1 - head;
  const indices = [...Array.from({ length: head }, (_, i) => i), ...Array.from({ length: tail }, (_, i) => size - tail + i)];
  return { indices, gapAfter: head - 1 };
}

/** Evenly spread neurons a dropout rate switches off (the same ones every time). */
export function droppedNeurons(shown: number, rate: number, seed?: number): Set<number> {
  const count = Math.round(rate * shown);
  const out = new Set<number>();
  if (seed !== undefined && seed !== 0) {
    // A seeded shuffle: the same seed drops the same neurons, a new seed others.
    const random = mulberry32(seed * 7919 + shown);
    const order = Array.from({ length: shown }, (_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    order.slice(0, count).forEach((i) => out.add(i));
    return out;
  }
  for (let k = 0; k < count; k++) out.add(Math.floor(((k + 0.5) * shown) / count));
  return out;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SUB = '₀₁₂₃₄₅₆₇₈₉';
const subscript = (n: number) => String(n).replace(/\d/g, (d) => SUB[Number(d)]!);

function layoutNetwork(b: Builder, net: NeuralNetwork, settings: NeuralSettings, seed?: number) {
  const { layers } = net;
  if (!layers.length) return;
  const down = settings.direction === 'down';
  const showWeights = settings.show.has('weights');
  const PITCH = showWeights ? PITCH_WEIGHTS : PITCH_PLAIN;
  const captions = layers.map((layer) => ({ name: layer.name, detail: captionDetail(layer) }));
  // Side by side, neighbouring captions must not run into each other.
  const widest = Math.max(...captions.map((c) => Math.max(b.width(c.name, SIZE.caption, 600), b.width(c.detail, SIZE.small))));
  const gapAlong = Math.max(showWeights ? 190 : net.component === 'layer' ? 170 : 130, down ? 0 : widest + 24);
  const columns = layers.map((layer) => {
    const vis = visibleNeurons(layer.size, settings.max);
    const slots = vis.indices.length + (vis.gapAfter !== undefined ? 1 : 0);
    return { layer, vis, slots };
  });
  const tallest = Math.max(...columns.map((c) => c.slots));
  // Position of each shown neuron: along = layer axis, across = neuron axis.
  const at = (along: number, across: number) => (down ? { x: across, y: along } : { x: along, y: across });
  const centres = columns.map((col, l) => {
    const offset = ((tallest - col.slots) * PITCH) / 2;
    const map = new Map<number, number>();
    col.vis.indices.forEach((index, k) => {
      const slot = col.vis.gapAfter !== undefined && k > col.vis.gapAfter ? k + 1 : k;
      map.set(index, offset + slot * PITCH + R);
    });
    return { along: l * gapAlong, map, offset };
  });
  const highlight = settings.highlight;
  const highlighted = (l: number, j: number) => !!highlight && layers[l]!.name === highlight.layer && j === highlight.index;
  const dropped = columns.map((col, l) => (col.layer.dropout ? new Set([...droppedNeurons(col.vis.indices.length, col.layer.dropout, seed === undefined ? undefined : seed + l)].map((k) => col.vis.indices[k]!)) : new Set<number>()));

  // Edges between consecutive layers (drawn first, under the neurons).
  for (let l = 1; l < layers.length; l++) {
    const prev = centres[l - 1]!;
    const cur = centres[l]!;
    const count = prev.map.size * cur.map.size;
    const base = count > 200 ? 0.18 : count > 60 ? 0.35 : 0.8;
    const label = showWeights && count <= 16;
    for (const [j, aj] of cur.map) {
      for (const [i, ai] of prev.map) {
        if (dropped[l - 1]!.has(i) || dropped[l]!.has(j)) continue;
        const lit = highlighted(l, j);
        const from = at(prev.along + R, ai);
        const to = at(cur.along - R, aj);
        if (down) {
          from.y = prev.along + R;
          to.y = cur.along - R;
        }
        const w = net.weights?.[l]?.[j]?.[i];
        const weight = w !== undefined ? formatNumber(w) : `w${subscript(j + 1)}${subscript(i + 1)}`;
        // Staggered along the edge by target neuron, so a source's labels don't stack where its edges start.
        const t = cur.map.size > 1 ? 0.25 + (0.45 * [...cur.map.keys()].indexOf(j)) / (cur.map.size - 1) : 0.4;
        b.add({ kind: 'line', id: `e${l}:${i}>${j}`, step: 2 * l - 1, role: lit ? 'accent' : 'edge', x1: from.x, y1: from.y, x2: to.x, y2: to.y, width: lit ? 1.5 : 0.75, opacity: highlight && !lit ? Math.min(base, 0.15) : base, link: { from: `n${l - 1}:${i}`, to: `n${l}:${j}`, weight, t, gap: l } });
        if (label) b.add({ kind: 'text', id: `w${l}:${i}>${j}`, step: 2 * l - 1, role: lit ? 'accent' : 'muted', x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t + 4, text: weight, size: 10, anchor: 'middle', halo: true, mono: w !== undefined });
      }
    }
  }

  // Neurons, labels and captions.
  columns.forEach((col, l) => {
    const { layer, vis } = col;
    const c = centres[l]!;
    const step = 2 * l;
    const role = layer.role;
    const biases = net.biases?.[l];
    for (const [j, across] of c.map) {
      const p = at(c.along, across);
      const off = dropped[l]!.has(j);
      const bias = settings.show.has('biases') && biases?.[j] !== undefined ? formatNumber(biases[j]!) : undefined;
      b.add({ kind: 'circle', id: `n${l}:${j}`, step, role, color: layer.color, x: p.x, y: p.y, r: R, dashed: off, crossed: off, strong: highlighted(l, j), opacity: off ? 0.6 : undefined, text: bias, textSize: 9, info: neuronInfo(net, l, j), pulse: off ? undefined : l });
      const label = layer.labels?.[j];
      const value = layer.values?.[j];
      const words = [label, value !== undefined ? (label ? `= ${formatNumber(value)}` : formatNumber(value)) : undefined].filter(Boolean).join(' ');
      if (!words) continue;
      const before = layer.role === 'input' || (l === 0 && layers.length === 1);
      if (down) b.add({ kind: 'text', id: `l${l}:${j}`, step, role: 'text', x: p.x, y: before ? p.y - R - 8 : p.y + R + 16, text: words, size: SIZE.value, anchor: 'middle', mono: value !== undefined && !label });
      else b.add({ kind: 'text', id: `l${l}:${j}`, step, role: 'text', x: before ? p.x - R - 8 : p.x + R + 8, y: p.y + 4, text: words, size: SIZE.value, anchor: before ? 'end' : 'start', mono: value !== undefined && !label });
    }
    if (vis.gapAfter !== undefined) {
      const across = c.offset + (vis.gapAfter + 1) * PITCH + R;
      const p = at(c.along, across);
      b.add({ kind: 'text', id: `g${l}`, step, role: 'muted', x: p.x, y: p.y + 5, text: down ? '⋯' : '⋮', size: 16, weight: 600, anchor: 'middle' });
    }
    // Caption: name, then size · activation.
    const detail = captions[l]!.detail;
    const span = tallest * PITCH - 10;
    if (down) {
      const x = span + 24;
      b.add({ kind: 'text', id: `c${l}`, step, role: 'text', x, y: c.along, text: layer.name, size: SIZE.caption, weight: 600, anchor: 'start' });
      b.add({ kind: 'text', id: `d${l}`, step, role: 'muted', x, y: c.along + 16, text: detail, size: SIZE.small, anchor: 'start' });
    } else {
      const y = span + 28;
      b.add({ kind: 'text', id: `c${l}`, step, role: 'text', x: c.along, y, text: layer.name, size: SIZE.caption, weight: 600, anchor: 'middle' });
      b.add({ kind: 'text', id: `d${l}`, step, role: 'muted', x: c.along, y: y + 16, text: detail, size: SIZE.small, anchor: 'middle' });
    }
  });

  if (settings.pass && layers.length > 1) {
    const step = 2 * layers.length - 1;
    const end = (layers.length - 1) * gapAlong;
    const forward = settings.pass === 'forward';
    const across = tallest * PITCH + (down ? 0 : 56);
    const [s, e] = forward ? [0, end] : [end, 0];
    const from = down ? { x: across + 150, y: s } : { x: s, y: across };
    const to = down ? { x: across + 150, y: e } : { x: e, y: across };
    b.add({ kind: 'line', id: 'pass', step, role: forward ? 'text' : 'accent', x1: from.x, y1: from.y, x2: to.x, y2: to.y, width: 1.5, dashed: !forward, arrow: true });
    const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    b.add({ kind: 'text', id: 'pass-label', step, role: forward ? 'text' : 'accent', x: down ? mid.x + 10 : mid.x, y: down ? mid.y : mid.y + 18, text: forward ? 'forward pass' : 'backward pass · gradients', size: SIZE.small, anchor: down ? 'start' : 'middle' });
  }
}

/** The card for one neuron: its incoming weights, bias and output. */
function neuronInfo(net: NeuralNetwork, l: number, j: number): NeuronInfo {
  const layer = net.layers[l]!;
  const title = `${layer.name} · ${layer.role === 'input' ? 'input' : 'neuron'} ${j + 1}`;
  const lines: string[] = [];
  const prev = net.layers[l - 1];
  const name = (i: number) => prev?.labels?.[i] ?? `${prev?.role === 'input' ? 'x' : 'a'}${subscript(i + 1)}`;
  if (prev) {
    const shown = Math.min(prev.size, 8);
    for (let i = 0; i < shown; i++) {
      const w = net.weights?.[l]?.[j]?.[i];
      lines.push(`${name(i)} × ${w !== undefined ? formatNumber(w) : `w${subscript(j + 1)}${subscript(i + 1)}`}`);
    }
    if (prev.size > shown) lines.push(`… ${prev.size - shown} more weights`);
    const b = net.biases?.[l]?.[j];
    lines.push(`bias ${b !== undefined ? formatNumber(b) : `b${subscript(j + 1)}`}`);
    if (layer.activation && layer.activation !== 'linear') lines.push(`activation ${ACTIVATION_LABEL[layer.activation]}`);
  }
  const value = layer.values?.[j];
  if (value !== undefined) lines.push(`${prev ? 'output' : 'value'} ${formatNumber(value)}`);
  if (!prev) lines.push(`feeds ${net.layers[l + 1]?.size ?? 0} neurons`);
  return { title, lines };
}

function captionDetail(layer: NeuralLayer): string {
  const unit = layer.role === 'input' ? (layer.size === 1 ? 'input' : 'inputs') : layer.size === 1 ? 'neuron' : 'neurons';
  return [`${layer.size.toLocaleString('en-US')} ${unit}`, layer.activation && layer.activation !== 'linear' ? ACTIVATION_LABEL[layer.activation] : undefined, layer.dropout ? `dropout ${formatNumber(layer.dropout)}` : undefined].filter(Boolean).join(' · ');
}

// --- Computational graph -----------------------------------------------------

function layoutCompute(b: Builder, graph: NeuralCompute, settings: NeuralSettings) {
  const result = evaluateGraph(graph.nodes, graph.backward);
  const { order, values, grads, edges, depth } = result;
  if (!order.length) return;
  const deepest = Math.max(...order.map((n) => depth.get(n)!));
  const columns: string[][] = Array.from({ length: deepest + 1 }, () => []);
  for (const name of graph.nodes.keys()) if (depth.has(name)) columns[depth.get(name)!]!.push(name);
  const COL = 190;
  const ROW = 96;
  const tallest = Math.max(...columns.map((c) => c.length));
  const pos = new Map<string, { x: number; y: number; half: number; circle: boolean }>();
  const label = (name: string) => (graph.nodes.get(name)!.constant ? '' : name.replace(/\d+$/, (d) => subscript(Number(d))));
  columns.forEach((names, d) => {
    const offset = ((tallest - names.length) * ROW) / 2;
    names.forEach((name, k) => {
      const node = graph.nodes.get(name)!;
      const y = offset + k * ROW;
      const x = d * COL;
      if (node.op) pos.set(name, { x, y, half: 22, circle: true });
      else {
        const text = node.constant ? formatNumber(node.value!) : `${label(name)} = ${formatNumber(node.value!)}`;
        const w = Math.max(52, b.width(text, SIZE.value) + 22);
        pos.set(name, { x, y, half: w / 2, circle: false });
      }
    });
  });
  const backSlot = (d: number) => deepest + 1 + (deepest - d);
  const backward = !!graph.backward;
  const consumers = new Map<string, number>();
  for (const node of graph.nodes.values()) for (const a of node.args) consumers.set(a, (consumers.get(a) ?? 0) + 1);

  for (const name of order) {
    const node = graph.nodes.get(name)!;
    const p = pos.get(name)!;
    const d = depth.get(name)!;
    if (node.op) {
      for (const arg of node.args) {
        const q = pos.get(arg)!;
        const dx = p.x - q.x;
        const dy = p.y - q.y;
        const len = Math.hypot(dx, dy) || 1;
        const x1 = q.circle ? q.x + (dx / len) * q.half : q.x + q.half;
        const y1 = q.circle ? q.y + (dy / len) * q.half : q.y;
        const x2 = p.x - (dx / len) * p.half;
        const y2 = p.y - (dy / len) * p.half;
        const edge = edges.get(`${arg}>${name}`);
        b.add({ kind: 'line', id: `e${d}:${arg}>${name}`, step: d, role: 'edge', x1, y1, x2, y2, width: 1, arrow: true, link: { from: `c:${arg}`, to: `c:${name}`, weight: '', t: 0.5, gap: d, back: edge ? backSlot(d) : undefined } });
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        b.add({ kind: 'text', id: `fv:${arg}>${name}`, step: d, role: 'text', x: mx, y: my - 7, text: formatNumber(values.get(arg)!), size: SIZE.small, anchor: 'middle', mono: true, halo: true });
        if (edge) {
          const words = settings.show.has('local') ? `${formatNumber(edge.grad)}  (×${formatNumber(edge.local)})` : formatNumber(edge.grad);
          b.add({ kind: 'text', id: `gv:${arg}>${name}`, step: backSlot(d), role: 'grad', x: mx, y: my + 15, text: words, size: SIZE.small, anchor: 'middle', mono: true, halo: true });
        }
      }
      b.add({ kind: 'circle', id: `c:${name}`, step: d, role: 'op', x: p.x, y: p.y, r: p.half, text: OP_SYMBOL[node.op], textSize: OP_SYMBOL[node.op].length > 2 ? 11 : 16, pulse: d });
      b.add({ kind: 'text', id: `cn:${name}`, step: d, role: 'muted', x: p.x, y: p.y - p.half - 8, text: label(name), size: SIZE.small, anchor: 'middle' });
    } else {
      const text = node.constant ? formatNumber(node.value!) : `${label(name)} = ${formatNumber(node.value!)}`;
      b.add({ kind: 'rect', id: `c:${name}`, step: 0, role: 'input', x: p.x - p.half, y: p.y - 17, w: p.half * 2, h: 34, rx: 6, text, textSize: SIZE.value, mono: true });
      const g = grads.get(name);
      // A name used more than once adds up its gradients: write the total under it.
      if (backward && g !== undefined && !node.constant && (consumers.get(name) ?? 0) > 1) b.add({ kind: 'text', id: `gt:${name}`, step: backSlot(0), role: 'grad', x: p.x, y: p.y + 32, text: `∂ ${formatNumber(g)}`, size: SIZE.small, anchor: 'middle', mono: true });
    }
    // Outputs (nothing takes them): an arrow out with the value, and the seed gradient.
    if (!consumers.has(name) && node.op) {
      const x1 = p.x + p.half;
      const x2 = x1 + 64;
      b.add({ kind: 'line', id: `out:${name}`, step: d, role: 'edge', x1, y1: p.y, x2, y2: p.y, width: 1, arrow: true });
      b.add({ kind: 'text', id: `ov:${name}`, step: d, role: 'text', x: x2 + 8, y: p.y + 4, text: `${label(name)} = ${formatNumber(values.get(name)!)}`, size: SIZE.value, weight: 600, anchor: 'start', mono: true });
      const g = grads.get(name);
      if (backward && g !== undefined) b.add({ kind: 'text', id: `og:${name}`, step: deepest + 1, role: 'grad', x: (x1 + x2) / 2, y: p.y + 15, text: formatNumber(g), size: SIZE.small, anchor: 'middle', mono: true, halo: true });
    }
  }
  // Legend.
  const bottom = tallest * ROW - ROW / 2 + 40;
  b.add({ kind: 'text', id: 'legend-f', step: 0, role: 'text', x: -pos.get(columns[0]![0]!)!.half, y: bottom, text: 'values (forward) above the arrows', size: SIZE.small, anchor: 'start' });
  if (backward) b.add({ kind: 'text', id: 'legend-b', step: backSlot(0), role: 'grad', x: -pos.get(columns[0]![0]!)!.half, y: bottom + 16, text: `gradients of ${label(graph.backward!.from)} (backward) below them`, size: SIZE.small, anchor: 'start' });
}

// --- One neuron --------------------------------------------------------------

function layoutNeuron(b: Builder, n: NeuralNeuron, settings: NeuralSettings) {
  const r = 17;
  const pitch = 48;
  const inputs = Math.max(1, n.inputs);
  const vis = visibleNeurons(inputs, Math.max(settings.max, 2));
  const slots = vis.indices.length + (vis.gapAfter !== undefined ? 1 : 0);
  const height = slots * pitch;
  const mid = Math.max(height / 2, 70);
  const top = mid - height / 2;
  const sum = { x: 230, y: mid, r: 28 };
  const z = n.values && n.weights ? weightedSum(n.values, n.weights, n.bias ?? 0) : undefined;
  const y = z !== undefined ? activate(n.activation, [z])[0] : undefined;

  vis.indices.forEach((i, k) => {
    const slot = vis.gapAfter !== undefined && k > vis.gapAfter ? k + 1 : k;
    const cy = top + slot * pitch + pitch / 2;
    const value = n.values?.[i];
    const text = value !== undefined ? formatNumber(value) : `x${subscript(i + 1)}`;
    b.add({ kind: 'circle', id: `x${i}`, step: 0, role: 'input', color: n.color, x: 0, y: cy, r, text, textSize: text.length > 4 ? 9 : 11 });
    const label = n.labels?.[i];
    if (label) b.add({ kind: 'text', id: `xl${i}`, step: 0, role: 'muted', x: -r - 8, y: cy + 4, text: label, size: SIZE.small, anchor: 'end' });
    const dx = sum.x - 0;
    const dy = cy - sum.y;
    const len = Math.hypot(dx, dy);
    const x2 = sum.x - (dx / len) * sum.r;
    const y2 = sum.y + (dy / len) * sum.r;
    b.add({ kind: 'line', id: `xe${i}`, step: 1, role: 'edge', x1: r, y1: cy, x2, y2, width: 1, arrow: true });
    const w = n.weights?.[i];
    const t = 0.42;
    b.add({ kind: 'text', id: `w${i}`, step: 1, role: 'muted', x: r + (x2 - r) * t, y: cy + (y2 - cy) * t - 5, text: w !== undefined ? `× ${formatNumber(w)}` : `× w${subscript(i + 1)}`, size: SIZE.small, anchor: 'middle', halo: true, mono: w !== undefined });
  });
  if (vis.gapAfter !== undefined) b.add({ kind: 'text', id: 'xg', step: 0, role: 'muted', x: 0, y: top + (vis.gapAfter + 1) * pitch + pitch / 2 + 5, text: '⋮', size: 16, weight: 600, anchor: 'middle' });

  b.add({ kind: 'circle', id: 'sum', step: 1, role: 'op', color: n.color, x: sum.x, y: sum.y, r: sum.r, text: 'Σ', textSize: 20 });
  // Bias, from above.
  const biasText = n.bias !== undefined ? `+ ${formatNumber(n.bias)}` : '+ b';
  b.add({ kind: 'text', id: 'bias', step: 2, role: 'text', x: sum.x, y: sum.y - sum.r - 44, text: `bias ${biasText.slice(2)}`, size: SIZE.small, anchor: 'middle', mono: n.bias !== undefined });
  b.add({ kind: 'line', id: 'bias-e', step: 2, role: 'edge', x1: sum.x, y1: sum.y - sum.r - 36, x2: sum.x, y2: sum.y - sum.r, width: 1, arrow: true });

  let x = sum.x + sum.r;
  const hasActivation = n.activation !== 'linear';
  if (hasActivation) {
    const box = { x: x + 56, w: 92, h: 44 };
    b.add({ kind: 'line', id: 'z-e', step: 3, role: 'edge', x1: x, y1: mid, x2: box.x, y2: mid, width: 1, arrow: true });
    b.add({ kind: 'text', id: 'z', step: 3, role: 'muted', x: (x + box.x) / 2, y: mid - 8, text: z !== undefined ? formatNumber(z) : 'z', size: SIZE.small, anchor: 'middle', mono: z !== undefined });
    b.add({ kind: 'rect', id: 'act', step: 3, role: 'op', color: n.color, x: box.x, y: mid - box.h / 2, w: box.w, h: box.h, rx: 8, text: ACTIVATION_LABEL[n.activation], textSize: 13 });
    x = box.x + box.w;
  }
  const out = { x: x + 70, r: 20 };
  b.add({ kind: 'line', id: 'y-e', step: 4, role: 'edge', x1: x, y1: mid, x2: out.x - out.r, y2: mid, width: 1, arrow: true });
  if (!hasActivation && z !== undefined) b.add({ kind: 'text', id: 'z', step: 4, role: 'muted', x: (x + out.x - out.r) / 2, y: mid - 8, text: formatNumber(z), size: SIZE.small, anchor: 'middle', mono: true });
  const outText = y !== undefined ? formatNumber(y) : 'y';
  b.add({ kind: 'circle', id: 'out', step: 4, role: 'output', color: n.color, x: out.x, y: mid, r: out.r, text: outText, textSize: outText.length > 4 ? 9 : 12 });
  b.add({ kind: 'text', id: 'out-l', step: 4, role: 'muted', x: out.x, y: mid + out.r + 16, text: 'output', size: SIZE.small, anchor: 'middle' });

  if (settings.show.has('sum')) {
    const line =
      n.values && n.weights
        ? `${n.values.map((v, i) => `${paren(v)}·${paren(n.weights![i] ?? 0)}`).join(' + ')}${n.bias !== undefined ? ` + ${paren(n.bias)}` : ''} = ${formatNumber(z!)}`
        : `z = ${Array.from({ length: Math.min(inputs, 4) }, (_, i) => `w${subscript(i + 1)}x${subscript(i + 1)}`).join(' + ')}${inputs > 4 ? ' + …' : ''} + b`;
    const bottom = Math.max(top + height, mid + 60) + 20;
    b.add({ kind: 'text', id: 'eq', step: 5, role: 'text', x: 0 - r, y: bottom, text: line, size: SIZE.value, anchor: 'start', mono: !!(n.values && n.weights) });
    if (hasActivation) b.add({ kind: 'text', id: 'eq2', step: 5, role: 'text', x: 0 - r, y: bottom + 20, text: z !== undefined ? `${ACTIVATION_LABEL[n.activation]}(${formatNumber(z)}) = ${formatNumber(y!)}` : `y = ${ACTIVATION_LABEL[n.activation]}(z)`, size: SIZE.value, anchor: 'start', mono: z !== undefined });
  }
}

const paren = (v: number) => (v < 0 ? `(${formatNumber(v)})` : formatNumber(v));

// --- Matrices (sets and batches) ---------------------------------------------

interface MatrixSpec {
  id: string;
  cells: string[][];
  rowHeaders?: string[];
  colHeaders?: string[];
  caption: string;
  role: NeuralRole;
  color?: string;
  /** Step per row (batches reveal one set at a time), else one step. */
  rowSteps?: number[];
  step: number;
  /** Shade each row as its own band (one set per row). */
  bands?: boolean;
  mono?: boolean;
}

const CELL_H = 30;

/** Draws a bracketed matrix with its top-left at (x, y); returns its size. */
function drawMatrix(b: Builder, x: number, y: number, m: MatrixSpec): { w: number; h: number; mid: number } {
  const cols = Math.max(...m.cells.map((r) => r.length), m.colHeaders?.length ?? 0, 1);
  const widths = Array.from({ length: cols }, (_, c) => Math.max(40, ...m.cells.map((r) => b.width(r[c] ?? '', SIZE.value) + 18), b.width(m.colHeaders?.[c] ?? '', SIZE.small) + 12));
  const rowHeaderW = m.rowHeaders ? Math.max(...m.rowHeaders.map((h) => b.width(h, SIZE.small))) + 14 : 0;
  const headerH = m.colHeaders ? 20 : 0;
  const left = x + rowHeaderW;
  const top = y + headerH;
  const innerW = widths.reduce((a, w) => a + w, 0);
  const h = m.cells.length * CELL_H;
  m.cells.forEach((row, r) => {
    const step = m.rowSteps?.[r] ?? m.step;
    if (m.bands) b.add({ kind: 'rect', id: `${m.id}-band${r}`, step, role: 'band', color: m.color, x: left + 3, y: top + r * CELL_H + 2, w: innerW - 6, h: CELL_H - 4, rx: 5 });
    let cx = left;
    row.forEach((cell, c) => {
      b.add({ kind: 'text', id: `${m.id}-${r}-${c}`, step, role: cell === '⋯' || cell === '⋮' ? 'muted' : 'text', x: cx + widths[c]! / 2, y: top + r * CELL_H + CELL_H / 2 + 4, text: cell, size: SIZE.value, anchor: 'middle', mono: m.mono });
      cx += widths[c]!;
    });
    const header = m.rowHeaders?.[r];
    if (header) b.add({ kind: 'text', id: `${m.id}-rh${r}`, step, role: 'muted', x: left - 12, y: top + r * CELL_H + CELL_H / 2 + 4, text: header, size: SIZE.small, anchor: 'end' });
  });
  let hx = left;
  m.colHeaders?.forEach((header, c) => {
    b.add({ kind: 'text', id: `${m.id}-ch${c}`, step: m.step, role: 'muted', x: hx + widths[c]! / 2, y: y + 12, text: header, size: SIZE.small, anchor: 'middle' });
    hx += widths[c]!;
  });
  const lip = 6;
  b.add({ kind: 'path', id: `${m.id}-l`, step: m.step, role: m.role === 'band' ? 'text' : m.role, color: m.color, d: `M${left + lip} ${top} H${left} V${top + h} H${left + lip}`, width: 1.5 });
  b.add({ kind: 'path', id: `${m.id}-r`, step: m.step, role: m.role === 'band' ? 'text' : m.role, color: m.color, d: `M${left + innerW - lip} ${top} H${left + innerW} V${top + h} H${left + innerW - lip}`, width: 1.5 });
  b.add({ kind: 'text', id: `${m.id}-cap`, step: m.step, role: 'muted', x: left + innerW / 2, y: top + h + 20, text: m.caption, size: SIZE.small, anchor: 'middle' });
  return { w: rowHeaderW + innerW, h: headerH + h + 26, mid: top + h / 2 };
}

/** Cells for a matrix, cut down to `max` rows / columns around ⋮ / ⋯. */
function cellsFor(rows: number, cols: number, value: (r: number, c: number) => string, max: number): { cells: string[][]; rowIndex: (number | undefined)[]; colIndex: (number | undefined)[] } {
  const pick = (n: number) => {
    const vis = visibleNeurons(n, max);
    const out: (number | undefined)[] = [];
    vis.indices.forEach((i, k) => {
      out.push(i);
      if (vis.gapAfter === k) out.push(undefined);
    });
    return out;
  };
  const rowIndex = pick(rows);
  const colIndex = pick(cols);
  const cells = rowIndex.map((r) => colIndex.map((c) => (r === undefined ? (c === undefined ? '' : '⋮') : c === undefined ? '⋯' : value(r, c))));
  return { cells, rowIndex, colIndex };
}

const symbol = (name: string, r: number | undefined, c: number) => `${name}${r === undefined ? '' : subscript(r + 1)}${subscript(c + 1)}`;

function layoutSet(b: Builder, set: NeuralSet) {
  const { cells, colIndex } = cellsFor(1, set.size, (_, c) => (set.values?.[c] !== undefined ? formatNumber(set.values[c]!) : `x${subscript(c + 1)}`), 12);
  const headers = set.features ? colIndex.map((c) => (c === undefined ? '' : (set.features![c] ?? ''))) : undefined;
  const caption = `1 set of ${set.size} ${set.size === 1 ? 'input' : 'inputs'} · shape (${set.size},)`;
  const box = drawMatrix(b, 0, 0, { id: 'set', cells, colHeaders: headers, caption, role: 'input', color: set.color, step: 0, bands: true, mono: !!set.values });
  if (set.label) {
    b.add({ kind: 'line', id: 'set-arrow', step: 1, role: 'edge', x1: box.w + 10, y1: box.mid, x2: box.w + 50, y2: box.mid, width: 1, arrow: true });
    b.add({ kind: 'text', id: 'set-label', step: 1, role: 'text', x: box.w + 58, y: box.mid + 4, text: set.label, size: SIZE.label, weight: 600, anchor: 'start' });
  }
}

function layoutBatch(b: Builder, batch: NeuralBatch, settings: NeuralSettings) {
  const { rows, cols, values } = batch.inputs;
  const max = Math.max(settings.max, 3);
  const x = cellsFor(rows, cols, (r, c) => (values ? formatNumber(values[r]![c]!) : symbol('x', r, c)), max);
  const rowHeaders = x.rowIndex.map((r) => (r === undefined ? '' : (batch.rowLabels?.[r] ?? `set ${r + 1}`)));
  const colHeaders = batch.features ? x.colIndex.map((c) => (c === undefined ? '' : (batch.features![c] ?? ''))) : undefined;
  const rowSteps = x.rowIndex.map((r, k) => (r === undefined ? x.rowIndex.length - 1 : k));
  const lastSet = x.rowIndex.length;
  const op = (id: string, text: string, at: number, mid: number, step: number) => b.add({ kind: 'text', id, step, role: 'text', x: at, y: mid + 6, text, size: 18, weight: 500, anchor: 'middle' });
  const caption = `X · ${rows} ${rows === 1 ? 'set' : 'sets'} × ${cols} inputs · (${rows}, ${cols})`;
  const xs = drawMatrix(b, 0, 0, { id: 'X', cells: x.cells, rowHeaders, colHeaders, caption, role: 'input', color: batch.color, rowSteps, step: 0, bands: true, mono: !!values });
  const W = batch.weights;
  if (!W) return;
  const neurons = W.length;
  let at = xs.w + 18;
  const mid = xs.mid;
  const step = lastSet;
  op('dot', '·', at, mid, step);
  at += 18;
  // Wᵀ: inputs × neurons, so each output column is one neuron.
  const wt = cellsFor(cols, neurons, (r, c) => formatNumber(W[c]?.[r] ?? 0), max);
  const wBox = drawMatrix(b, at, mid - (wt.cells.length * CELL_H) / 2, { id: 'W', cells: wt.cells, caption: `Wᵀ · (${cols}, ${neurons})`, role: 'hidden', step, mono: true });
  at += wBox.w + 18;
  let next = step + 1;
  if (batch.biases) {
    op('plus', '+', at, mid, next);
    at += 18;
    const bc = cellsFor(1, neurons, (_, c) => formatNumber(batch.biases![c] ?? 0), max);
    const bBox = drawMatrix(b, at, mid - CELL_H / 2, { id: 'b', cells: bc.cells, caption: `b · (${neurons},)`, role: 'hidden', step: next, mono: true });
    at += bBox.w + 18;
    next++;
  }
  op('eq', '=', at, mid, next);
  at += 18;
  const outs = batch.outputs;
  const o = cellsFor(rows, neurons, (r, c) => (outs ? formatNumber(outs[r]![c]!) : symbol('y', r, c)), max);
  const fn = batch.activation && batch.activation !== 'linear' ? `${ACTIVATION_LABEL[batch.activation]}(X·Wᵀ + b)` : 'outputs';
  drawMatrix(b, at, mid - (o.cells.length * CELL_H) / 2, { id: 'Y', cells: o.cells, caption: `${fn} · (${rows}, ${neurons})`, role: 'output', step: next, bands: true, mono: !!outs });
}

// --- Bounds -------------------------------------------------------------------

function finish(b: Builder, measure: TextMeasurer, padding = PAD): NeuralLayout {
  const { parts } = b;
  const steps = parts.reduce((n, p) => Math.max(n, p.step + 1), 0);
  if (!parts.length) return { width: 240, height: 120, parts, steps: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x1: number, y1: number, x2: number, y2: number) => {
    minX = Math.min(minX, x1);
    minY = Math.min(minY, y1);
    maxX = Math.max(maxX, x2);
    maxY = Math.max(maxY, y2);
  };
  for (const p of parts) {
    if (p.kind === 'circle') grow(p.x - p.r, p.y - p.r, p.x + p.r, p.y + p.r);
    else if (p.kind === 'line') grow(Math.min(p.x1, p.x2), Math.min(p.y1, p.y2), Math.max(p.x1, p.x2), Math.max(p.y1, p.y2));
    else if (p.kind === 'rect') grow(p.x, p.y, p.x + p.w, p.y + p.h);
    else if (p.kind === 'text') {
      const w = measure(p.text, { size: p.size, weight: p.weight ?? 400 });
      const x1 = p.anchor === 'start' ? p.x : p.anchor === 'end' ? p.x - w : p.x - w / 2;
      grow(x1, p.y - p.size, x1 + w, p.y + p.size * 0.3);
    } else {
      const nums = p.d.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
      // Paths here are M x y H x V y H x: alternate x / y as written.
      const [mx, my, h1, v1, h2] = nums;
      if (mx !== undefined) grow(Math.min(mx, h1 ?? mx, h2 ?? mx), Math.min(my!, v1 ?? my!), Math.max(mx, h1 ?? mx, h2 ?? mx), Math.max(my!, v1 ?? my!));
    }
  }
  const dx = padding - minX;
  const dy = padding - minY;
  const moved = parts.map((p): NeuralPart => {
    if (p.kind === 'line') return { ...p, x1: p.x1 + dx, y1: p.y1 + dy, x2: p.x2 + dx, y2: p.y2 + dy };
    if (p.kind === 'path') return { ...p, d: shiftPath(p.d, dx, dy) };
    return { ...p, x: p.x + dx, y: p.y + dy };
  });
  return { width: Math.ceil(maxX - minX + 2 * padding), height: Math.ceil(maxY - minY + 2 * padding), parts: moved, steps };
}

/** Shifts an `M x y H x V y H x` path. */
function shiftPath(d: string, dx: number, dy: number): string {
  return d.replace(/([MHV])\s*(-?\d+(?:\.\d+)?)(?:\s+(-?\d+(?:\.\d+)?))?/g, (_, cmd: string, a: string, c?: string) => {
    if (cmd === 'M') return `M${Number(a) + dx} ${Number(c) + dy}`;
    if (cmd === 'H') return `H${Number(a) + dx}`;
    return `V${Number(a) + dy}`;
  });
}

