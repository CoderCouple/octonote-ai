import { describe, expect, it } from 'vitest';
import { isCanvasDocument, resizeItem, resizeItems, type CanvasDocument } from '../src/canvas/model';
import { pieceBox, fillPiece, squeezePiece, unsqueezePiece, activationAttachments, activationSlot, layerCentres, cellValue, setCell, transposeMatrix, connectLayers, connectNeurons, forgetLayers, layerChain, layerInputs, pieceBounds, randomParams, LAYER_GAP, newPiece, pieceLinks, pieceSize, piecesToSource, removeLink, removeNeuron, slotAfter, snapPieces, toggleDropout } from '../src/neural/pieces';
import { parseNeural } from '../src/neural/parse';

const doc = (items: CanvasDocument['items']): CanvasDocument => ({ version: 1, items });

describe('neural pieces', () => {
  it('are valid canvas items and size themselves', () => {
    const layer = newPiece('a', 'layer', 'hidden', { x: 0, y: 0 });
    expect(isCanvasDocument(doc([layer]))).toBe(true);
    expect(pieceSize({ piece: 'layer', size: 4 }).h).toBeLessThan(pieceSize({ piece: 'layer', size: 6 }).h);
    // Big layers fold: 784 draws no taller than 8.
    expect(pieceSize({ piece: 'layer', size: 784 }).h).toBe(pieceSize({ piece: 'layer', size: 8 }).h);
    expect(isCanvasDocument(doc([{ ...layer, size: 0 }]))).toBe(false);
  });

  it('a layer let go near the slot after another snaps into it and connects', () => {
    const input = newPiece('in', 'layer', 'input', { x: 0, y: 0 });
    const hidden = newPiece('h', 'layer', 'hidden', { x: 0, y: 0 });
    const slot = slotAfter(input, hidden);
    const near = { ...hidden, x: slot.x + 30, y: slot.y - 40 };
    const snapped = snapPieces(doc([input, near]), ['h']);
    const moved = snapped.items.find((i) => i.id === 'h')!;
    expect({ x: moved.x, y: moved.y }).toEqual(slot);
    expect(moved.x - (input.x + input.w)).toBe(LAYER_GAP);
    expect([...layerChain(snapped.items)]).toEqual([['in', 'h']]);
    expect(pieceLinks(snapped.items)).toHaveLength(3 * 4);
    // Far away: no snap, no connection.
    const far = { ...hidden, x: 2000, y: 2000 };
    expect(snapPieces(doc([input, far]), ['h']).items[1]).toBe(far);
    expect(pieceLinks([input, far])).toHaveLength(0);
  });

  it('selected layers become an nn network, in order', () => {
    const a = newPiece('a', 'layer', 'input', { x: 0, y: 0 });
    const b = { ...newPiece('b', 'layer', 'hidden', { x: 300, y: 0 }), size: 5 };
    const c = newPiece('c', 'layer', 'output', { x: 600, y: 0 });
    const source = piecesToSource([c, a, b])!;
    expect(source).toBe('nn network\ntitle Neural network\ninput Inputs [size: 3]\ndense Hidden 1 [size: 5, activation: relu]\ndense Output [size: 2, activation: softmax]\n');
    expect(parseNeural(source).diagnostics).toEqual([]);
  });

  it('a neuron, a matrix and a vector become their figures', () => {
    const n = { ...newPiece('n', 'neuron', undefined, { x: 0, y: 0 }), size: 5 };
    expect(parseNeural(piecesToSource([n])!).body).toMatchObject({ component: 'neuron', inputs: 5, activation: 'linear' });
    // The activation is its own piece, snapped onto the neuron's output.
    const act = { ...newPiece('s', 'activation', undefined, { x: 0, y: 0 }), activation: 'sigmoid' as const };
    const near = { ...act, x: n.x + n.w + 70, y: act.y };
    const snapped = snapPieces(doc([n, near]), ['s']).items[1]!;
    expect({ x: snapped.x, y: snapped.y }).toEqual(activationSlot(n));
    expect([...activationAttachments([n, snapped])]).toEqual([['s', 'n']]);
    expect(parseNeural(piecesToSource([n, snapped])!).body).toMatchObject({ component: 'neuron', inputs: 5, activation: 'sigmoid' });
    const m = { ...newPiece('m', 'matrix', undefined, { x: 0, y: 0 }), size: 32, cols: 4 };
    expect(parseNeural(piecesToSource([m])!).body).toMatchObject({ component: 'batch', inputs: { rows: 32, cols: 4 } });
    const v = { ...newPiece('v', 'vector', undefined, { x: 0, y: 0 }), size: 3, values: [1, 2, 3] };
    expect(parseNeural(piecesToSource([v])!).body).toMatchObject({ component: 'set', size: 3, values: [1, 2, 3] });
    expect(piecesToSource([n, m])).toBeUndefined();
  });

  it('connections: cut one, add one, connect whole layers, renumber on delete', () => {
    const a = newPiece('a', 'layer', 'input', { x: 0, y: 0 });
    const b = { ...newPiece('b', 'layer', 'hidden', { x: 0, y: 0 }), ...slotAfter(a, newPiece('b', 'layer', 'hidden', { x: 0, y: 0 })) };
    const c = { ...newPiece('c', 'layer', 'output', { x: 2000, y: 2000 }) };
    let d = doc([a, b, c]);
    expect(pieceLinks(d.items)).toHaveLength(12);
    d = removeLink(d, 'd|a|0|b|1');
    expect(pieceLinks(d.items)).toHaveLength(11);
    // Adding it back uncuts it.
    d = connectNeurons(d, 'a', 0, 'b', 1);
    expect(pieceLinks(d.items)).toHaveLength(12);
    // A single connection to a layer that isn't snapped.
    d = connectNeurons(d, 'a', 2, 'c', 0);
    expect(pieceLinks(d.items).filter((l) => l.key.startsWith('e|'))).toEqual([expect.objectContaining({ from: 'a', i: 2, to: 'c', j: 0 })]);
    // A whole layer by dragging from its border.
    d = connectLayers(d, 'b', 'c');
    expect(pieceLinks(d.items).filter((l) => l.from === 'b' && l.to === 'c')).toHaveLength(4 * 2);
    // Dropout marks, then deleting neuron 0 of b renumbers b's marks and links.
    d = toggleDropout(d, 'b', 2);
    d = removeLink(d, 'd|b|3|c|1');
    d = removeNeuron(d, 'b', 0);
    const b2 = d.items.find((i) => i.id === 'b') as { size: number; dropped?: number[]; cut?: string[] };
    expect(b2.size).toBe(3);
    expect(b2.dropped).toEqual([1]);
    expect(b2.cut).toEqual(['c|2|1']);
    expect(pieceLinks(d.items).some((l) => l.off)).toBe(true);
    // Deleting a layer forgets links to it.
    const gone = forgetLayers({ ...d, items: d.items.filter((i) => i.id !== 'c') }, ['c']);
    expect((gone.items.find((i) => i.id === 'a') as { edges?: unknown[] }).edges).toEqual([]);
  });

  it('dropout marks become the layer’s dropout rate in the figure', () => {
    const a = newPiece('a', 'layer', 'input', { x: 0, y: 0 });
    const b = { ...newPiece('b', 'layer', 'hidden', { x: 300, y: 0 }), dropped: [0, 2] };
    expect(piecesToSource([a, b])).toContain('dropout Hidden 1 [rate: 0.5]');
  });

  it('a layer knows its inputs, so W is (inputs, neurons) and b is (1, neurons)', () => {
    const a = newPiece('a', 'layer', 'input', { x: 0, y: 0 });
    const b = { ...newPiece('b', 'layer', 'hidden', { x: 0, y: 0 }), ...slotAfter(a, newPiece('b', 'layer', 'hidden', { x: 0, y: 0 })) };
    const c = newPiece('c', 'layer', 'output', { x: 3000, y: 0 });
    let items = [a, b, c];
    expect([...layerInputs(items)]).toEqual([['b', 3]]);
    items = connectLayers({ version: 1, items }, 'b', 'c').items as typeof items;
    expect(layerInputs(items).get('c')).toBe(4);
    const { weights, biases } = randomParams(3, 4, 7);
    expect(weights).toHaveLength(3);
    expect(weights.every((row) => row.length === 4 && row.every((w) => Math.abs(w) < 0.06))).toBe(true);
    expect(biases).toEqual([0, 0, 0, 0]);
    expect(randomParams(3, 4, 7)).toEqual({ weights, biases });
    // W and b under the layer count towards what an export shows.
    expect(pieceBounds(b, 3).h).toBeGreaterThan(b.h);
    expect(pieceBounds({ ...b, params: false }, 3)).toMatchObject({ h: b.h + 34 });
  });

  it('typed values: set, read, clear back to a symbol', () => {
    const b = newPiece('b', 'layer', 'hidden', { x: 0, y: 0 });
    let d = doc([b]);
    d = setCell(d, 'b|W|2|1', -0.91);
    expect(cellValue(d, 'b|W|2|1')).toBe(-0.91);
    expect((d.items[0] as { weights: unknown }).weights).toEqual([[], [], [null, -0.91]]);
    d = setCell(d, 'b|b|0|3', 0.5);
    expect(cellValue(d, 'b|b|0|3')).toBe(0.5);
    d = setCell(d, 'b|W|2|1', undefined);
    expect(cellValue(d, 'b|W|2|1')).toBeUndefined();
    const m = { ...newPiece('m', 'matrix', undefined, { x: 0, y: 0 }), size: 2, cols: 3, values: [[1, 2, 3], [4, 5, 6]] };
    expect(transposeMatrix(m)).toMatchObject({ size: 3, cols: 2, values: [[1, 4], [2, 5], [3, 6]] });
  });

  it('weights, biases and inputs go into the figure, which works out the outputs', () => {
    // The book's layer: inputs 1, 2, 3, 2.5 through three neurons.
    const a = { ...newPiece('a', 'layer', 'input', { x: 0, y: 0 }), size: 4, values: [1, 2, 3, 2.5] };
    const W = [
      [0.2, 0.5, -0.26],
      [0.8, -0.91, -0.27],
      [-0.5, 0.26, 0.17],
      [1, -0.5, 0.87],
    ];
    const b = { ...newPiece('b', 'layer', 'output', { x: 300, y: 0 }), size: 3, activation: undefined, weights: W, biases: [2, 3, 0.5] };
    const source = piecesToSource([a, b])!;
    expect(source).toContain('input Inputs [size: 4, values: 1 2 3 2.5]');
    expect(source).toContain('weights Output:\n  0.2, 0.5, -0.26\n');
    expect(source).toContain('biases Output: 2, 3, 0.5');
    const parsed = parseNeural(source);
    expect(parsed.diagnostics).toEqual([]);
    if (parsed.body?.component !== 'network') throw new Error('not a network');
    expect(parsed.body.layers[1]!.values!.map((v) => Number(v.toFixed(3)))).toEqual([4.8, 1.21, 2.385]);
  });

  it('fill a matrix or vector like NumPy', () => {
    const m = { ...newPiece('m', 'matrix', undefined, { x: 0, y: 0 }), size: 2, cols: 3 };
    expect(fillPiece(m, 'zeros', 1).values).toEqual([[0, 0, 0], [0, 0, 0]]);
    expect(fillPiece(m, 'ones', 1).values).toEqual([[1, 1, 1], [1, 1, 1]]);
    expect(fillPiece(m, 'arange', 1).values).toEqual([[0, 1, 2], [3, 4, 5]]);
    expect(fillPiece(m, 'eye', 1).values).toEqual([[1, 0, 0], [0, 1, 0]]);
    const ints = (fillPiece(m, 'integers', 7).values as number[][]).flat();
    expect(ints.every((n) => Number.isInteger(n) && n >= 0 && n <= 9)).toBe(true);
    const rand = (fillPiece(m, 'rand', 7).values as number[][]).flat();
    expect(rand.every((n) => n >= 0 && n < 1)).toBe(true);
    // Seeded: the same seed gives the same numbers.
    expect(fillPiece(m, 'randn', 3).values).toEqual(fillPiece(m, 'randn', 3).values);
    const v = { ...newPiece('v', 'vector', undefined, { x: 0, y: 0 }), size: 4 };
    expect(fillPiece(v, 'arange', 1).values).toEqual([0, 1, 2, 3]);
    expect(isCanvasDocument(doc([{ ...v, ...fillPiece(v, 'randn', 9) }]))).toBe(true);
  });

  it('unsqueeze a vector to a row or column and squeeze it back', () => {
    const v = { ...newPiece('v', 'vector', undefined, { x: 0, y: 0 }), size: 3, values: [1, 2, 3] };
    const row = { ...v, ...unsqueezePiece(v, 0) };
    expect(row).toMatchObject({ piece: 'matrix', size: 1, cols: 3, values: [[1, 2, 3]] });
    const col = { ...v, ...unsqueezePiece(v, 1) };
    expect(col).toMatchObject({ piece: 'matrix', size: 3, cols: 1, values: [[1], [2], [3]] });
    expect(isCanvasDocument(doc([row, col].map((i, k) => ({ ...i, id: `i${k}` }))))).toBe(true);
    expect({ ...col, ...squeezePiece(col) }).toMatchObject({ piece: 'vector', size: 3, values: [1, 2, 3] });
    expect({ ...row, ...squeezePiece(row) }).toMatchObject({ piece: 'vector', size: 3, values: [1, 2, 3] });
    // Only an axis of size 1 can go.
    expect(squeezePiece({ ...newPiece('m', 'matrix', undefined, { x: 0, y: 0 }), size: 2, cols: 3 })).toBeUndefined();
    expect(unsqueezePiece(row, 0)).toBeUndefined();
  });

  it('resizing zooms a piece evenly and its neurons move with it', () => {
    const layer = newPiece('a', 'layer', 'hidden', { x: 100, y: 100 });
    // Drag the bottom-right corner to twice the width.
    const big = resizeItem(doc([layer]), 'a', { x: layer.x, y: layer.y, w: layer.w * 2, h: layer.h * 1.2 }).items[0] as typeof layer;
    expect(big.scale).toBe(2);
    expect({ x: big.x, y: big.y, w: big.w, h: big.h }).toEqual({ x: layer.x, y: layer.y, ...pieceBox({ ...layer, scale: 2 }) });
    const c0 = layerCentres(layer)[1]!;
    const c1 = layerCentres(big)[1]!;
    expect(c1.x - big.x).toBeCloseTo((c0.x - layer.x) * 2);
    expect(c1.y - big.y).toBeCloseTo((c0.y - layer.y) * 2);
    expect(isCanvasDocument(doc([big]))).toBe(true);
    // Dragging the top-left corner keeps the bottom-right corner put.
    const small = resizeItem(doc([layer]), 'a', { x: layer.x + layer.w / 2, y: layer.y + layer.h / 2, w: layer.w / 2, h: layer.h / 2 }).items[0]!;
    expect(small.x + small.w).toBeCloseTo(layer.x + layer.w, -1);
    expect(small.y + small.h).toBeCloseTo(layer.y + layer.h, -1);
    // Changing the neuron count keeps the zoom.
    const grown = { ...big, size: 6, ...pieceBox({ ...big, size: 6 }) };
    expect(grown.h).toBe(Math.round(pieceSize({ piece: 'layer', size: 6 }).h * 2));
    // Group resize zooms evenly too, never stretches.
    const m = newPiece('m', 'matrix', undefined, { x: 0, y: 0 });
    const out = resizeItems(doc([m]), ['m'], m, { x: m.x, y: m.y, w: m.w * 3, h: m.h * 1.5 }).items[0]!;
    expect(out.w / m.w).toBeCloseTo(out.h / m.h, 1);
  });
});
