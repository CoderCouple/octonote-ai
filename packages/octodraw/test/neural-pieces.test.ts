import { describe, expect, it } from 'vitest';
import { isCanvasDocument, type CanvasDocument } from '../src/canvas/model';
import { layerChain, LAYER_GAP, newPiece, pieceLinks, pieceSize, piecesToSource, slotAfter, snapPieces } from '../src/neural/pieces';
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
    const n = { ...newPiece('n', 'neuron', undefined, { x: 0, y: 0 }), size: 5, activation: 'sigmoid' as const };
    expect(parseNeural(piecesToSource([n])!).body).toMatchObject({ component: 'neuron', inputs: 5, activation: 'sigmoid' });
    const m = { ...newPiece('m', 'matrix', undefined, { x: 0, y: 0 }), size: 32, cols: 4 };
    expect(parseNeural(piecesToSource([m])!).body).toMatchObject({ component: 'batch', inputs: { rows: 32, cols: 4 } });
    const v = { ...newPiece('v', 'vector', undefined, { x: 0, y: 0 }), size: 3, values: [1, 2, 3] };
    expect(parseNeural(piecesToSource([v])!).body).toMatchObject({ component: 'set', size: 3, values: [1, 2, 3] });
    expect(piecesToSource([n, m])).toBeUndefined();
  });
});
