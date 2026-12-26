import { describe, expect, it } from 'vitest';
import { isCanvasDocument, type NeuralItem } from '../src/canvas/model';
import { newPiece, pieceBox } from '../src/neural/pieces';
import { answerIsRight, emptySheetView, sheetAction, sheetAnswer, sheetCompute, sheetExplain, sheetNumbers, sheetOrder } from '../src/neural/sheet';

const sheet = (patch: Partial<NeuralItem> = {}): NeuralItem => ({ ...newPiece('s', 'sheet', undefined, { x: 0, y: 0 }), ...patch });

describe('by-hand worksheet', () => {
  it('is a valid piece that sizes itself', () => {
    const s = sheet();
    expect(isCanvasDocument({ version: 1, items: [s] })).toBe(true);
    expect(pieceBox({ ...s, outs: 4 }).w).toBeGreaterThan(pieceBox(s).w);
    expect(pieceBox({ ...s, activation: undefined }).w).toBeLessThan(pieceBox(s).w);
  });

  it('works out Z = X·W + b and the activation', () => {
    // X = [[1,2,-1],[0,1,3]], W = [[1,-1],[0,2],[2,1]], b = [-1,0]
    const { Z, H } = sheetCompute(sheet());
    expect(Z).toEqual([
      [1 + 0 - 2 - 1, -1 + 4 - 1 + 0],
      [0 + 0 + 6 - 1, 0 + 2 + 3 + 0],
    ]);
    expect(H).toEqual([
      [0, 2],
      [5, 5],
    ]);
    // An empty input leaves the answers that need it unknown.
    const gap = sheetCompute(sheet({ values: [[1, null, -1], [0, 1, 3]] }));
    expect(gap.Z[0]).toEqual([null, null]);
    expect(gap.Z[1]).toEqual([5, 5]);
  });

  it('writes the sum out', () => {
    expect(sheetExplain(sheet(), { grid: 'z', r: 0, c: 0 })).toBe('z₁₁ = row 1 of X · column 1 of W + b₁ = 1·1 + 2·0 + (−1)·2 + (−1) = −2');
    expect(sheetExplain(sheet(), { grid: 'z', r: 0, c: 0 }, true)).toMatch(/= \?$/);
    expect(sheetExplain(sheet(), { grid: 'h', r: 0, c: 0 })).toBe('h₁₁ = ReLU(z₁₁) = max(0, −2) = 0');
  });

  it('steps through the answers, Z first', () => {
    const s = sheet();
    expect(sheetOrder(s)).toHaveLength(8);
    let view = sheetAction(s, emptySheetView(), 'mode|step') as ReturnType<typeof emptySheetView>;
    expect(view.mode).toBe('step');
    view = sheetAction(s, view, 'step|next') as typeof view;
    expect(view).toMatchObject({ step: 1, focus: { grid: 'z', r: 0, c: 0 } });
    view = sheetAction(s, view, 'step|back') as typeof view;
    expect(view.step).toBe(0);
    // Clicking a hidden answer reveals everything up to it.
    view = sheetAction(s, view, 'h|1|1') as typeof view;
    expect(view.step).toBe(8);
  });

  it('checks practice answers', () => {
    const s = sheet();
    const view = sheetAction(s, emptySheetView(), 'mode|practice') as ReturnType<typeof emptySheetView>;
    expect(sheetAction(s, view, 'z|0|0')).toBe('answer');
    const typed = sheetAnswer(view, 'z|0|0', -2);
    expect(typed.answers).toEqual({ 'z|0|0': -2 });
    expect(answerIsRight(0.88, 1 / (1 + Math.exp(-2)))).toBe(true);
    expect(answerIsRight(0.8, 0.881)).toBe(false);
    expect(sheetAction(s, typed, 'practice|reset')).toMatchObject({ answers: {} });
  });

  it('makes new small whole numbers of the right shape', () => {
    const p = sheetNumbers({ size: 3, cols: 2, outs: 4 }, 5);
    expect((p.values as number[][]).length).toBe(3);
    expect(p.weights!.length).toBe(2);
    expect(p.biases!.length).toBe(4);
    expect([...(p.values as number[][]).flat(), ...p.weights!.flat(), ...(p.biases as number[])].every((v) => v !== null && Number.isInteger(v) && v >= -2 && v <= 3)).toBe(true);
  });
});
