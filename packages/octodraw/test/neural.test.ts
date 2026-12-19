import { describe, expect, it } from 'vitest';
import { detectDiagramType } from '../src/dsl/detect';
import { renderSourceSvg } from '../src/export/source';
import { validateDiagram } from '../src/ai/generate';
import { droppedNeurons, layoutNeural, visibleNeurons } from '../src/neural/layout';
import { activate, formatNumber } from '../src/neural/math';
import { evaluateGraph, localDerivatives, parseExpression } from '../src/neural/autograd';
import { addHiddenLayer, applyNeuralEdit, dropTileOnNeural } from '../src/neural/edit';
import { parseNeural } from '../src/neural/parse';
import { NEURAL_TEMPLATES } from '../src/neural/templates';
import { lightTheme } from '../src/theme/tokens';

const round = (rows: number[][]) => rows.map((r) => r.map((v) => Number(v.toFixed(3))));

describe('neural figures', () => {
  it('is detected from its first line only', () => {
    expect(detectDiagramType('// lesson\nnn network\ninput x [size: 2]')).toBe('neural');
    expect(detectDiagramType('title nn\nA > B')).toBe('flow');
    expect(detectDiagramType('nnx > y')).toBe('flow');
  });

  it.each(NEURAL_TEMPLATES)('template $label parses cleanly, lays out and renders', async ({ source }) => {
    const doc = parseNeural(source);
    expect(doc.diagnostics).toEqual([]);
    expect(doc.body).toBeDefined();
    const layout = layoutNeural(doc);
    expect(layout.parts.length).toBeGreaterThan(0);
    for (const p of layout.parts) for (const v of Object.values(p)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    expect(layout.width).toBeGreaterThan(0);
    const { svg } = await renderSourceSvg(source, { theme: lightTheme });
    expect(svg).toContain('od-neural');
    expect(validateDiagram(source).errors).toEqual([]);
  });

  it('a neuron computes the book’s 2.3', () => {
    const doc = parseNeural('nn neuron\ninputs 1, 2, 3\nweights 0.2, 0.8, -0.5\nbias 2\nshow sum');
    const text = layoutNeural(doc).parts.filter((p) => p.kind === 'text').map((p) => (p as { text: string }).text);
    expect(text).toContain('1·0.2 + 2·0.8 + 3·(−0.5) + 2 = 2.3');
  });

  it('a layer computes its outputs', () => {
    const doc = parseNeural(NEURAL_TEMPLATES.find((t) => t.id === 'nn-layer')!.source);
    if (doc.body?.component !== 'layer') throw new Error('not a layer');
    expect(doc.body.layers[1]!.values!.map((v) => Number(v.toFixed(3)))).toEqual([4.8, 1.21, 2.385]);
  });

  it('a batch is its sets stacked, and computes X · Wᵀ + b', () => {
    const doc = parseNeural(NEURAL_TEMPLATES.find((t) => t.id === 'nn-batch')!.source);
    if (doc.body?.component !== 'batch') throw new Error('not a batch');
    expect(doc.body.inputs).toMatchObject({ rows: 3, cols: 4 });
    expect(round(doc.body.outputs!)).toEqual([
      [4.8, 1.21, 2.385],
      [8.9, -1.81, 0.2],
      [1.41, 1.051, 0.026],
    ]);
  });

  it('a batch of a shape only needs no values', () => {
    const doc = parseNeural('nn batch\nsets 32 [inputs: 4]');
    expect(doc.diagnostics).toEqual([]);
    expect(doc.body).toMatchObject({ component: 'batch', inputs: { rows: 32, cols: 4 } });
  });

  it('flags sets of different sizes in one batch', () => {
    const doc = parseNeural('nn batch\nset 1, 2, 3\nset 1, 2');
    expect(doc.diagnostics.map((d) => d.line)).toContain(3);
  });

  it('keeps going past bad lines', () => {
    const doc = parseNeural('nn network\ninput x [size: 3]\ndense [size: 2]\ndense Hidden [size: lots]\ndense Out [size: 2, activation: magic]');
    expect(doc.diagnostics.map((d) => d.line)).toEqual([3, 4, 5]);
    if (doc.body?.component !== 'network') throw new Error('not a network');
    expect(doc.body.layers.map((l) => l.name)).toEqual(['x', 'Out']);
    expect(doc.body.layers[1]!.role).toBe('output');
  });

  it('names unknown components', () => {
    expect(parseNeural('nn transformer').diagnostics[0]!.message).toMatch(/Unknown component 'transformer'/);
  });

  it('big layers show the first and last neurons around ⋮', () => {
    expect(visibleNeurons(5, 8)).toEqual({ indices: [0, 1, 2, 3, 4] });
    expect(visibleNeurons(784, 8)).toEqual({ indices: [0, 1, 2, 3, 781, 782, 783], gapAfter: 3 });
    const layout = layoutNeural(parseNeural('nn network\ninput Pixels [size: 784]\ndense Out [size: 10]'));
    expect(layout.parts.some((p) => p.kind === 'text' && p.text === '⋮')).toBe(true);
    expect(layout.parts.some((p) => p.kind === 'text' && p.text === '784 inputs')).toBe(true);
  });

  it('dropout switches off the same neurons every time', () => {
    expect([...droppedNeurons(10, 0.2)]).toEqual([2, 7]);
    const layout = layoutNeural(parseNeural('nn network\ninput x [size: 4]\ndense H [size: 8]\ndropout H [rate: 0.2]\ndense y [size: 2]'));
    expect(layout.parts.filter((p) => p.kind === 'circle' && p.crossed)).toHaveLength(2);
  });

  it('highlights a neuron and its incoming edges', () => {
    const layout = layoutNeural(parseNeural('nn network\ninput x [size: 3]\ndense H [size: 4]\nhighlight H.2'));
    const lit = layout.parts.filter((p) => p.kind === 'line' && p.role === 'accent');
    expect(lit).toHaveLength(3);
  });

  it('formats numbers like the book', () => {
    expect(formatNumber(2.3000000000000003)).toBe('2.3');
    expect(formatNumber(-0.5)).toBe('−0.5');
    expect(formatNumber(-0.0001)).toBe('0');
    expect(activate('softmax', [1, 1]).map((v) => formatNumber(v))).toEqual(['0.5', '0.5']);
  });

  it('a Layer dropped on a network adds a hidden layer before the output', () => {
    const source = 'nn network\n// my net\ninput x [size: 3]\ndense Hidden 1 [size: 4]\ndense Out [size: 2]\n';
    const next = dropTileOnNeural(source, 'nn-layer')!;
    expect(next).toBe('nn network\n// my net\ninput x [size: 3]\ndense Hidden 1 [size: 4]\ndense Hidden 2 [size: 4, activation: relu]\ndense Out [size: 2]\n');
    expect(parseNeural(next).diagnostics).toEqual([]);
    expect(addHiddenLayer('nn network\ninput x [size: 3]')).toBe('nn network\ninput x [size: 3]\ndense Hidden 1 [size: 4, activation: relu]');
  });

  it('a Set dropped on a batch adds a set; other drops make a new figure', () => {
    const batch = 'nn batch\nset 1, 2 [label: a]\nset 3, 4\nbiases 1';
    expect(dropTileOnNeural(batch, 'nn-set')).toBe('nn batch\nset 1, 2 [label: a]\nset 3, 4\nset 3, 4\nbiases 1');
    expect(dropTileOnNeural('nn batch\nsets 5 [inputs: 3]', 'nn-set')).toBe('nn batch\nsets 5 [inputs: 3]\nset 0, 0, 0');
    expect(dropTileOnNeural(batch, 'nn-layer')).toBeUndefined();
    expect(dropTileOnNeural('A > B', 'nn-layer')).toBeUndefined();
  });

  it('the computational graph gives the book’s chapter 9 gradients', () => {
    const doc = parseNeural(NEURAL_TEMPLATES.find((t) => t.id === 'nn-compute')!.source);
    expect(doc.diagnostics).toEqual([]);
    if (doc.body?.component !== 'compute') throw new Error('not a graph');
    const r = evaluateGraph(doc.body.nodes, doc.body.backward);
    expect(r.values.get('z')).toBe(6);
    expect(r.values.get('y')).toBe(6);
    expect(['w0', 'w1', 'w2', 'x0', 'x1', 'x2', 'b'].map((n) => r.grads.get(n))).toEqual([1, -2, 3, -3, -1, 2, 1]);
  });

  it('local derivatives match finite differences', () => {
    const h = 1e-6;
    const cases: [Parameters<typeof localDerivatives>[0], number[]][] = [['mul', [2, -3, 0.5]], ['div', [3, 4]], ['sub', [5, 2]], ['exp', [0.7]], ['log', [2.5]], ['sigmoid', [0.3]], ['tanh', [-0.4]], ['max', [1, 3]]];
    for (const [op, args] of cases) {
      const nodes = new Map(args.map((v, i) => [`a${i}`, { name: `a${i}`, args: [], value: v, line: 1 }]));
      nodes.set('o', { name: 'o', op, args: args.map((_, i) => `a${i}`), line: 1 } as never);
      const r = evaluateGraph(nodes, { from: 'o', seed: 1 });
      args.forEach((v, i) => {
        const bumped = new Map(nodes);
        bumped.set(`a${i}`, { name: `a${i}`, args: [], value: v + h, line: 1 });
        const numeric = (evaluateGraph(bumped).values.get('o')! - r.values.get('o')!) / h;
        expect(r.grads.get(`a${i}`)).toBeCloseTo(numeric, 4);
      });
    }
  });

  it('reads expressions and reports bad ones', () => {
    expect(parseExpression('x0 * w0')).toEqual({ op: 'mul', args: ['x0', 'w0'] });
    expect(parseExpression('a + b + 1')).toEqual({ op: 'add', args: ['a', 'b', '1'] });
    expect(parseExpression('relu(z)')).toEqual({ op: 'relu', args: ['z'] });
    expect(parseExpression('-3')).toEqual({ value: -3 });
    expect(parseExpression('a + b * c')).toHaveProperty('error');
    expect(parseNeural('nn compute\na = b + 1').diagnostics[0]!.message).toMatch(/'b' isn't defined/);
    expect(parseNeural('nn compute\na = b + 1\nb = a * 2').diagnostics.some((d) => /itself/.test(d.message))).toBe(true);
  });

  it('dropout drops a new random set each pass, the same set for the same pass', () => {
    const a = [...droppedNeurons(8, 0.5, 3)];
    expect(a).toHaveLength(4);
    expect([...droppedNeurons(8, 0.5, 3)]).toEqual(a);
    expect([1, 2, 4, 5, 6].some((seed) => [...droppedNeurons(8, 0.5, seed)].join() !== a.join())).toBe(true);
    expect(dropTileOnNeural('nn network\ninput x [size: 2]\ndense H [size: 4]\ndense y [size: 1]', 'nn-dropout')).toBe('nn network\ninput x [size: 2]\ndense H [size: 4]\ndropout H [rate: 0.5]\ndense y [size: 1]');
  });

  it('toolbar edits rewrite only what they change', () => {
    const net = 'nn network\ninput x [size: 3] // features\ndense H [size: 4, activation: relu]\ndropout H [rate: 0.2]\ndense y [size: 2]';
    expect(applyNeuralEdit(net, { kind: 'layer-size', layer: 'H', size: 6 })).toContain('dense H [size: 6, activation: relu]');
    expect(applyNeuralEdit(net, { kind: 'layer-activation', layer: 'y', activation: 'softmax' })).toContain('dense y [size: 2, activation: softmax]');
    expect(applyNeuralEdit(net, { kind: 'layer-activation', layer: 'H' })).toContain('dense H [size: 4]');
    expect(applyNeuralEdit(net, { kind: 'layer-size', layer: 'x', size: 5 })).toContain('input x [size: 5] // features');
    expect(applyNeuralEdit(net, { kind: 'remove-layer', layer: 'H' })).toBe('nn network\ninput x [size: 3] // features\ndense y [size: 2]');
    const layer = NEURAL_TEMPLATES.find((t) => t.id === 'nn-layer')!.source;
    const wider = applyNeuralEdit(layer, { kind: 'inputs', count: 5 });
    expect(parseNeural(wider).diagnostics).toEqual([]);
    expect(wider).toContain('inputs 1, 2, 3, 2.5, 0');
    expect(wider).toContain('  0.2, 0.8, -0.5, 1, 0');
    const more = applyNeuralEdit(layer, { kind: 'neurons', count: 4 });
    expect(parseNeural(more).diagnostics).toEqual([]);
    expect(more).toContain('biases 2, 3, 0.5, 0');
    const batch = NEURAL_TEMPLATES.find((t) => t.id === 'nn-batch')!.source;
    expect(parseNeural(applyNeuralEdit(batch, { kind: 'sets', count: 5 })).body).toMatchObject({ inputs: { rows: 5, cols: 4 } });
    expect(parseNeural(applyNeuralEdit(batch, { kind: 'inputs', count: 2 })).diagnostics).toEqual([]);
    expect(applyNeuralEdit('nn neuron\ninputs 3', { kind: 'activation', activation: 'sigmoid' })).toBe('nn neuron\ninputs 3\nactivation sigmoid');
  });
});
