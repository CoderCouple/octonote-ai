import { describe, expect, it } from 'vitest';
import { isCanvasDocument, type CanvasDocument } from '../src/canvas/model';
import { activationAttachments, activationSlot, cellValue, setCell, transposeMatrix, connectLayers, connectNeurons, forgetLayers, layerChain, layerInputs, pieceBounds, randomParams, LAYER_GAP, newPiece, pieceLinks, pieceSize, piecesToSource, removeLink, removeNeuron, slotAfter, snapPieces, toggleDropout } from '../src/neural/pieces';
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
});
