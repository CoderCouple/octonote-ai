import { findClosingBracket, splitOutsideQuotes, stripComment, unquote } from '../dsl/parse';
import type { Diagnostic, Severity } from '../dsl/types';
import { evaluateGraph, parseExpression, type ComputeNode } from './autograd';
import { activate, layerSums } from './math';
import {
  ACTIVATIONS,
  DEFAULT_MAX_NEURONS,
  NEURAL_COMPONENTS,
  type Activation,
  type NeuralComponent,
  type NeuralDoc,
  type NeuralLayer,
  type NeuralBatch,
  type NeuralNetwork,
  type NeuralNeuron,
  type NeuralSettings,
} from './model';

// Error tolerant, line by line: a bad line becomes a diagnostic and is skipped,
// so half-typed code still draws.

/** Neural code starts with `nn` on its first line (after blank lines and comments). */
export function isNeuralSource(source: string): boolean {
  for (const raw of source.split(/\r?\n/)) {
    const line = stripComment(raw).trim();
    if (!line) continue;
    return /^nn(\s|$)/.test(line);
  }
  return false;
}

const MAX_SIZE = 100_000;
const SHOW_WORDS = ['local', 'sizes', 'activations', 'weights', 'biases', 'sum', 'output', 'outputs', 'labels', 'values'];

interface Line {
  no: number;
  raw: string;
  text: string;
  /** 0-based column where `text` starts in `raw`. */
  at: number;
}

export function parseNeural(source: string): NeuralDoc {
  const diagnostics: Diagnostic[] = [];
  const settings: { -readonly [K in keyof NeuralSettings]: NeuralSettings[K] } = { direction: 'right', max: DEFAULT_MAX_NEURONS, show: new Set<string>() };
  const show = settings.show as Set<string>;
  const report = (line: Line, message: string, severity: Severity = 'error', from = line.at, to = line.at + line.text.length) =>
    diagnostics.push({ severity, message, line: line.no, column: from + 1, endColumn: Math.max(from + 2, to + 1) });

  const lines: Line[] = source.split(/\r?\n/).map((raw, i) => {
    const stripped = stripComment(raw);
    const text = stripped.trim();
    return { no: i + 1, raw, text, at: stripped.length - stripped.trimStart().length };
  });

  const header = lines.find((l) => l.text);
  let component: NeuralComponent | undefined;
  if (header) {
    const word = header.text.split(/\s+/)[1];
    if ((NEURAL_COMPONENTS as readonly string[]).includes(word ?? '')) component = word as NeuralComponent;
    else report(header, word ? `Unknown component '${word}'. Use one of: ${NEURAL_COMPONENTS.join(', ')}` : `Name the component: nn ${NEURAL_COMPONENTS.join(' | nn ')}`);
  }

  // Network / layer state.
  const layers: NeuralLayer[] = [];
  const dropouts: { name: string; rate: number; line: Line }[] = [];
  // Network parameters by layer name: W rows as the book writes them (one row per input) and b.
  const netWeights = new Map<string, { rows: number[][]; line: Line }>();
  const netBiases = new Map<string, { values: number[]; line: Line }>();
  let layerInputs: { count?: number; values?: number[]; labels?: string[]; line: Line } | undefined;
  let layerNeurons: { size: number; activation?: Activation; labels?: string[]; color?: string; line: Line } | undefined;
  let matrix: number[][] | undefined;
  let biases: number[] | undefined;
  // Neuron state.
  const neuron: Partial<NeuralNeuron> & { inputsLine?: Line } = {};
  /** Rows written on the lines below `weights` / `inputs`. */
  let rowsTarget: number[][] | undefined;
  // Set / batch state.
  const sets: { values: number[]; label?: string; line: Line }[] = [];
  let shapeOnly: { rows: number; cols: number } | undefined;
  let inputRows: number[][] | undefined;
  let features: string[] | undefined;
  let activation: Activation | undefined;
  let color: string | undefined;
  let setLabel: string | undefined;
  let setInputs: { count?: number; values?: number[]; line: Line } | undefined;
  // Computational graph state.
  const graph = new Map<string, ComputeNode>();
  let backward: { from: string; seed: number; line: Line } | undefined;
  let constants = 0;
  let highlightRaw: { text: string; line: Line } | undefined;

  for (const line of lines) {
    if (!line.text || line === header) continue;
    const numbers = parseNumbers(line.text);
    if (rowsTarget && numbers) {
      rowsTarget.push(numbers);
      continue;
    }
    rowsTarget = undefined;
    const space = line.text.search(/\s/);
    const keyword = space < 0 ? line.text : line.text.slice(0, space);
    const rest = space < 0 ? '' : line.text.slice(space).trim();
    const restAt = line.at + (space < 0 ? line.text.length : line.text.indexOf(rest, space));

    // Settings shared by every component.
    if (keyword === 'title') {
      settings.title = unquote(rest) || undefined;
      continue;
    }
    if (keyword === 'direction') {
      if (rest === 'right' || rest === 'down') settings.direction = rest;
      else report(line, `direction is right or down`, 'warning', restAt);
      continue;
    }
    if (keyword === 'max') {
      const n = Number(rest);
      if (Number.isInteger(n) && n >= 2) settings.max = n;
      else report(line, 'max is a whole number of neurons, 2 or more', 'warning', restAt);
      continue;
    }
    if (keyword === 'show') {
      for (const word of rest.split(/[\s,]+/).filter(Boolean)) {
        if (SHOW_WORDS.includes(word)) show.add(word === 'outputs' ? 'output' : word);
        else report(line, `Can't show '${word}'. Use: ${SHOW_WORDS.join(', ')}`, 'warning', restAt);
      }
      continue;
    }
    if (keyword === 'highlight') {
      highlightRaw = { text: rest, line };
      continue;
    }
    if (keyword === 'pass') {
      if (rest === 'forward' || rest === 'backward') settings.pass = rest;
      else report(line, 'pass is forward or backward', 'warning', restAt);
      continue;
    }

    if (component === 'network' && (keyword === 'weights' || keyword === 'biases')) {
      // `weights Hidden 1:` then one row per input below; `biases Hidden 1: 0, 0, 0`.
      const colon = rest.indexOf(':');
      const name = (colon < 0 ? rest : rest.slice(0, colon)).trim();
      const after = colon < 0 ? '' : rest.slice(colon + 1).trim();
      if (!name) {
        report(line, `Name the layer: ${keyword} Hidden 1: …`);
        continue;
      }
      if (keyword === 'biases') {
        const values = parseNumbers(after);
        if (values) netBiases.set(name, { values, line });
        else report(line, 'Write the biases after a colon: biases Hidden 1: 0, 0, 0', 'error', restAt);
        continue;
      }
      const rows: number[][] = [];
      const inline = after ? parseNumbers(after) : undefined;
      if (after && !inline) report(line, 'Weights go on the lines below, one row per input', 'error', restAt);
      if (inline) rows.push(inline);
      netWeights.set(name, { rows, line });
      rowsTarget = rows;
      continue;
    }
    if (component === 'network') {
      if (keyword === 'input' || keyword === 'dense' || keyword === 'dropout') {
        const { name, props } = splitNameProps(rest, restAt, line, report);
        if (!name) {
          report(line, `Name the layer: ${keyword} Hidden 1 [size: 4]`);
          continue;
        }
        if (keyword === 'dropout') {
          const rate = Number(props.get('rate') ?? NaN);
          if (rate >= 0 && rate < 1) dropouts.push({ name, rate, line });
          else report(line, 'dropout needs [rate: 0…1], e.g. [rate: 0.1]');
          continue;
        }
        const size = parseSize(props.get('size'));
        if (size === undefined) {
          report(line, `Give the layer a size: ${keyword} ${name} [size: 4]`);
          continue;
        }
        const layer: NeuralLayer = { name, role: keyword === 'input' ? 'input' : 'hidden', size, line: line.no };
        readLayerProps(layer, props, line, report, keyword === 'input' ? ['size', 'labels', 'color', 'values'] : ['size', 'activation', 'labels', 'color']);
        if (layers.some((l) => l.name === name)) report(line, `There is already a layer called '${name}'`, 'warning');
        layers.push(layer);
        continue;
      }
    }

    if (component === 'layer') {
      if (keyword === 'inputs') {
        const { name, props } = splitNameProps(rest, restAt, line, report);
        const parsed = countOrValues(name);
        if (!parsed) {
          report(line, 'inputs is a count (inputs 3) or values (inputs 1, 2, 3)', 'error', restAt);
          continue;
        }
        layerInputs = { ...parsed, labels: words(props.get('labels')), line };
        continue;
      }
      if (keyword === 'neurons') {
        const { name, props } = splitNameProps(rest, restAt, line, report);
        const size = parseSize(name);
        if (size === undefined) {
          report(line, 'neurons is a count: neurons 4 [activation: relu]', 'error', restAt);
          continue;
        }
        const layer: NeuralLayer = { name: 'Layer', role: 'output', size, line: line.no };
        readLayerProps(layer, props, line, report, ['activation', 'labels', 'color']);
        layerNeurons = { size, activation: layer.activation, labels: layer.labels, color: layer.color, line };
        continue;
      }
      if (keyword === 'weights') {
        matrix = [];
        const inline = rest ? parseNumbers(rest) : undefined;
        if (rest && !inline) report(line, 'weights are rows of numbers, one row per neuron, on the lines below', 'error', restAt);
        if (inline) matrix.push(inline);
        rowsTarget = matrix;
        continue;
      }
      if (keyword === 'biases') {
        const values = parseNumbers(rest);
        if (values) biases = values;
        else report(line, 'biases is a list of numbers, one per neuron', 'error', restAt);
        continue;
      }
    }

    if (component === 'compute') {
      if (keyword === 'backward') {
        const m = /^([A-Za-z_][\w.']*)\s*(?:=\s*(.+))?$/.exec(rest);
        const seed = m?.[2] === undefined ? 1 : Number(m[2].replace(/−/g, '-'));
        if (m && Number.isFinite(seed)) backward = { from: m[1]!, seed, line };
        else report(line, 'Write backward <output> (= 1), e.g. backward y = 1', 'error', restAt);
        continue;
      }
      const eq = line.text.indexOf('=');
      const name = eq > 0 ? line.text.slice(0, eq).trim() : '';
      if (eq > 0 && /^[A-Za-z_][\w.']*$/.test(name)) {
        const parsed = parseExpression(line.text.slice(eq + 1));
        if ('error' in parsed) {
          report(line, parsed.error, 'error', line.at + eq + 1);
          continue;
        }
        if (graph.has(name)) report(line, `'${name}' is already defined; the later line wins`, 'warning', line.at, line.at + name.length);
        if ('value' in parsed) graph.set(name, { name, args: [], value: parsed.value, line: line.no });
        else {
          const args = parsed.args.map((arg) => {
            if (!/^-?\d*\.?\d+$/.test(arg)) return arg;
            const id = `${arg}#${++constants}`;
            graph.set(id, { name: id, args: [], value: Number(arg), line: line.no, constant: true });
            return id;
          });
          graph.set(name, { name, op: parsed.op, args, line: line.no });
        }
        continue;
      }
    }

    if (component === 'set' || component === 'batch') {
      if (keyword === 'color') {
        color = rest || undefined;
        continue;
      }
      if (keyword === 'features') {
        features = words(rest.replace(/,/g, ' '));
        continue;
      }
      if (keyword === 'activation' && component === 'batch') {
        activation = parseActivation(rest);
        if (!activation) report(line, `Unknown activation '${rest}'. Use one of: ${ACTIVATIONS.join(', ')}`, 'warning', restAt);
        continue;
      }
    }

    if (component === 'set') {
      if (keyword === 'inputs') {
        const { name, props } = splitNameProps(rest, restAt, line, report);
        const parsed = countOrValues(name);
        if (!parsed) {
          report(line, 'inputs is a count (inputs 4) or values (inputs 1, 2, 3, 2.5)', 'error', restAt);
          continue;
        }
        setInputs = { ...parsed, line };
        features = words(props.get('features')) ?? features;
        continue;
      }
      if (keyword === 'label') {
        setLabel = unquote(rest) || undefined;
        continue;
      }
    }

    if (component === 'batch') {
      if (keyword === 'set') {
        const { name, props } = splitNameProps(rest, restAt, line, report);
        const values = parseNumbers(name);
        if (values) sets.push({ values, label: props.get('label') || undefined, line });
        else report(line, 'A set is its input values: set 1, 2, 3, 2.5', 'error', restAt);
        continue;
      }
      if (keyword === 'sets') {
        const { name, props } = splitNameProps(rest, restAt, line, report);
        const rows = parseSize(name);
        const cols = parseSize(props.get('inputs') ?? props.get('features') ?? '');
        if (rows !== undefined && cols !== undefined) shapeOnly = { rows, cols };
        else report(line, 'sets is a count with its size: sets 32 [inputs: 4]', 'error', restAt);
        continue;
      }
      if (keyword === 'inputs') {
        inputRows = [];
        const inline = rest ? parseNumbers(rest) : undefined;
        if (rest && !inline) report(line, 'inputs are rows of numbers, one set per line, on the lines below', 'error', restAt);
        if (inline) inputRows.push(inline);
        rowsTarget = inputRows;
        continue;
      }
      if (keyword === 'weights') {
        matrix = [];
        const inline = rest ? parseNumbers(rest) : undefined;
        if (rest && !inline) report(line, 'weights are rows of numbers, one row per neuron, on the lines below', 'error', restAt);
        if (inline) matrix.push(inline);
        rowsTarget = matrix;
        continue;
      }
      if (keyword === 'biases') {
        const values = parseNumbers(rest);
        if (values) biases = values;
        else report(line, 'biases is a list of numbers, one per neuron', 'error', restAt);
        continue;
      }
    }

    if (component === 'neuron') {
      if (keyword === 'inputs') {
        const { name, props } = splitNameProps(rest, restAt, line, report);
        const parsed = countOrValues(name);
        if (!parsed) {
          report(line, 'inputs is a count (inputs 3) or values (inputs 1, 2, 3)', 'error', restAt);
          continue;
        }
        neuron.inputs = parsed.count ?? parsed.values!.length;
        neuron.values = parsed.values;
        neuron.labels = words(props.get('labels'));
        neuron.inputsLine = line;
        continue;
      }
      if (keyword === 'weights') {
        const values = parseNumbers(rest);
        if (values) neuron.weights = values;
        else report(line, 'weights is a list of numbers, one per input', 'error', restAt);
        continue;
      }
      if (keyword === 'bias') {
        const value = Number(rest);
        if (rest && Number.isFinite(value)) neuron.bias = value;
        else report(line, 'bias is a number', 'error', restAt);
        continue;
      }
      if (keyword === 'activation') {
        const activation = parseActivation(rest);
        if (activation) neuron.activation = activation;
        else report(line, `Unknown activation '${rest}'. Use one of: ${ACTIVATIONS.join(', ')}`, 'warning', restAt);
        continue;
      }
      if (keyword === 'color') {
        neuron.color = rest || undefined;
        continue;
      }
    }

    if (component) report(line, `'${keyword}' isn't part of nn ${component}`, 'warning', line.at, line.at + keyword.length);
  }

  let body: NeuralDoc['body'];
  if (component === 'network') {
    for (const d of dropouts) {
      const layer = layers.find((l) => l.name === d.name);
      if (layer) layer.dropout = d.rate;
      else report(d.line, `No layer called '${d.name}'`, 'warning');
    }
    const last = layers[layers.length - 1];
    if (last && last.role !== 'input' && layers.length > 1) last.role = 'output';
    // Parameters: stored neuron-major (weights[l][j][i]), written input-major as in the book.
    const weights: (number[][] | undefined)[] = layers.map(() => undefined);
    const biases: (number[] | undefined)[] = layers.map(() => undefined);
    for (const [name, w] of netWeights) {
      const l = layers.findIndex((x) => x.name === name);
      if (l <= 0) {
        report(w.line, l === 0 ? 'An input layer has no weights' : `No layer called '${name}'`, 'warning');
        continue;
      }
      const inputs = layers[l - 1]!.size;
      if (w.rows.length !== inputs || w.rows.some((r) => r.length !== layers[l]!.size)) {
        report(w.line, `${name}'s weights are ${inputs} rows (one per input) of ${layers[l]!.size} numbers (one per neuron)`, 'warning');
        continue;
      }
      weights[l] = Array.from({ length: layers[l]!.size }, (_, j) => w.rows.map((row) => row[j]!));
    }
    for (const [name, b] of netBiases) {
      const l = layers.findIndex((x) => x.name === name);
      if (l <= 0 || b.values.length !== layers[l]!.size) {
        report(b.line, l <= 0 ? `No hidden or output layer called '${name}'` : `${name} has ${layers[l]!.size} neurons but ${b.values.length} biases`, 'warning');
        continue;
      }
      biases[l] = b.values;
    }
    // With input values and every layer's weights, work out each layer's outputs.
    if (layers[0]?.values?.length === layers[0]?.size && layers.slice(1).every((_, k) => weights[k + 1])) {
      let x = layers[0]!.values!;
      for (let l = 1; l < layers.length; l++) {
        x = activate(layers[l]!.activation, layerSums(x, weights[l]!, biases[l]));
        layers[l]!.values = x;
      }
    }
    body = { component: 'network', layers, weights, biases };
  } else if (component === 'layer') {
    body = buildLayer(layerInputs, layerNeurons, matrix, biases, report, header!);
  } else if (component === 'neuron') {
    const inputs = neuron.inputs ?? neuron.weights?.length ?? 3;
    if (neuron.weights && neuron.weights.length !== inputs) report(neuron.inputsLine ?? header!, `${inputs} inputs but ${neuron.weights.length} weights`, 'warning');
    body = { component: 'neuron', inputs, values: neuron.values, weights: neuron.weights, bias: neuron.bias, activation: neuron.activation ?? 'linear', labels: neuron.labels, color: neuron.color };
  } else if (component === 'set') {
    const size = setInputs?.count ?? setInputs?.values?.length ?? features?.length ?? 4;
    if (features && features.length !== size) report(setInputs?.line ?? header!, `${size} inputs but ${features.length} feature names`, 'warning');
    body = { component: 'set', size, values: setInputs?.values, features, label: setLabel, color };
  } else if (component === 'compute') {
    for (const node of graph.values()) {
      const missing = node.args.find((a) => !graph.has(a));
      if (missing) {
        const line = lines[node.line - 1]!;
        report(line, `'${missing}' isn't defined. Give it a value first, e.g. ${missing} = 1`);
      }
    }
    if (backward && !graph.has(backward.from)) report(backward.line, `'${backward.from}' isn't defined`);
    for (const problem of evaluateGraph(graph).problems.filter((p) => /itself/.test(p.message))) report(lines[graph.get(problem.name)!.line - 1]!, problem.message);
    body = { component: 'compute', nodes: graph, backward: backward && graph.has(backward.from) ? { from: backward.from, seed: backward.seed } : undefined };
  } else if (component === 'batch') {
    body = buildBatch(sets, inputRows, shapeOnly, matrix, biases, activation, features, color, report, header!);
  }

  if (highlightRaw && body && (body.component === 'network' || body.component === 'layer')) {
    const match = /^(.+?)\.(\d+)$/.exec(highlightRaw.text);
    const layer = match && body.layers.find((l) => l.name === match[1]);
    const index = match ? Number(match[2]) - 1 : -1;
    if (layer && index >= 0 && index < layer.size) settings.highlight = { layer: layer.name, index, line: highlightRaw.line.no };
    else report(highlightRaw.line, 'highlight a neuron as <layer>.<number>, e.g. highlight Hidden 1.2', 'warning');
  }

  return { body, settings, diagnostics };
}

function buildLayer(
  inputs: { count?: number; values?: number[]; labels?: string[]; line: Line } | undefined,
  neurons: { size: number; activation?: Activation; labels?: string[]; color?: string; line: Line } | undefined,
  matrix: number[][] | undefined,
  biases: number[] | undefined,
  report: (line: Line, message: string, severity?: Severity) => void,
  header: Line,
): NeuralNetwork {
  const inputCount = inputs?.count ?? inputs?.values?.length ?? matrix?.[0]?.length ?? 3;
  const size = neurons?.size ?? matrix?.length ?? biases?.length ?? 4;
  const where = neurons?.line ?? header;
  if (matrix && matrix.length !== size) report(where, `${size} neurons but ${matrix.length} rows of weights`, 'warning');
  if (matrix?.some((row) => row.length !== inputCount)) report(inputs?.line ?? where, `Each row of weights needs ${inputCount} numbers, one per input`, 'warning');
  if (biases && biases.length !== size) report(where, `${size} neurons but ${biases.length} biases`, 'warning');
  const input: NeuralLayer = { name: 'Inputs', role: 'input', size: inputCount, labels: inputs?.labels, values: inputs?.values, line: inputs?.line.no ?? header.no };
  const output: NeuralLayer = { name: 'Neurons', role: 'output', size, activation: neurons?.activation, labels: neurons?.labels, color: neurons?.color, line: where.no };
  const valid = inputs?.values && matrix && matrix.length === size && matrix.every((row) => row.length === inputCount);
  if (valid) output.values = activate(output.activation, layerSums(inputs.values!, matrix, biases));
  return { component: 'layer', layers: [input, output], weights: [undefined, matrix], biases: [undefined, biases] };
}

function buildBatch(
  sets: { values: number[]; label?: string; line: Line }[],
  inputRows: number[][] | undefined,
  shapeOnly: { rows: number; cols: number } | undefined,
  matrix: number[][] | undefined,
  biases: number[] | undefined,
  activation: Activation | undefined,
  features: string[] | undefined,
  color: string | undefined,
  report: (line: Line, message: string, severity?: Severity) => void,
  header: Line,
): NeuralBatch {
  const values = sets.length ? sets.map((s) => s.values) : inputRows?.length ? inputRows : undefined;
  const cols = values?.[0]?.length ?? shapeOnly?.cols ?? matrix?.[0]?.length ?? features?.length ?? 4;
  const rows = values?.length ?? shapeOnly?.rows ?? 3;
  for (const set of sets) if (set.values.length !== cols) report(set.line, `Every set in a batch has the same number of inputs (${cols})`);
  if (features && features.length !== cols) report(header, `${cols} inputs but ${features.length} feature names`, 'warning');
  const fits = !!values && values.every((row) => row.length === cols);
  let outputs: number[][] | undefined;
  if (matrix?.length) {
    if (matrix.some((row) => row.length !== cols)) report(header, `Each row of weights needs ${cols} numbers, one per input`, 'warning');
    else if (biases && biases.length !== matrix.length) report(header, `${matrix.length} neurons but ${biases.length} biases`, 'warning');
    else if (fits) outputs = values!.map((row) => activate(activation, layerSums(row, matrix, biases)));
  }
  return {
    component: 'batch',
    inputs: { rows, cols, values: fits ? values : undefined },
    rowLabels: sets.some((s) => s.label) ? sets.map((s) => s.label) : undefined,
    weights: matrix?.length ? matrix : undefined,
    biases,
    activation,
    features,
    outputs,
    color,
  };
}

function readLayerProps(layer: NeuralLayer, props: Map<string, string>, line: Line, report: (line: Line, message: string, severity?: Severity) => void, allowed: string[]): void {
  for (const [key, value] of props) {
    if (!allowed.includes(key)) {
      report(line, `Unknown property '${key}'`, 'warning');
      continue;
    }
    if (key === 'activation') {
      const activation = parseActivation(value);
      if (activation) layer.activation = activation;
      else report(line, `Unknown activation '${value}'. Use one of: ${ACTIVATIONS.join(', ')}`, 'warning');
    } else if (key === 'labels') layer.labels = words(value);
    else if (key === 'color') layer.color = value || undefined;
    else if (key === 'values') layer.values = parseNumbers(value.replace(/\s+/g, ', '));
  }
}

function splitNameProps(rest: string, restAt: number, line: Line, report: (line: Line, message: string, severity?: Severity, from?: number, to?: number) => void): { name: string; props: Map<string, string> } {
  const props = new Map<string, string>();
  const open = rest.indexOf('[');
  if (open < 0) return { name: rest.trim(), props };
  const close = findClosingBracket(rest, open);
  if (close < 0) {
    report(line, "Missing closing ']'", 'error', restAt + open);
    return { name: rest.slice(0, open).trim(), props };
  }
  for (const part of splitOutsideQuotes(rest.slice(open + 1, close), ',')) {
    const text = part.text.trim();
    if (!text) continue;
    const colon = text.indexOf(':');
    if (colon < 0) {
      report(line, `Write properties as key: value ('${text}')`, 'warning', restAt + open + 1 + part.start);
      continue;
    }
    props.set(text.slice(0, colon).trim().toLowerCase(), unquote(text.slice(colon + 1).trim()));
  }
  return { name: rest.slice(0, open).trim(), props };
}

/** `1, 2, -0.5` or `1 2 -0.5` → numbers; undefined unless every token is a number. */
export function parseNumbers(text: string): number[] | undefined {
  const tokens = text.replace(/−/g, '-').split(/[\s,]+/).filter(Boolean);
  if (!tokens.length) return undefined;
  const values = tokens.map(Number);
  return values.every(Number.isFinite) ? values : undefined;
}

/** `3` is a count; a list, or any number with a decimal point, is values. */
function countOrValues(text: string): { count?: number; values?: number[] } | undefined {
  const values = parseNumbers(text);
  if (!values) return undefined;
  if (values.length === 1 && /^\d+$/.test(text.trim())) {
    const size = parseSize(text);
    return size === undefined ? undefined : { count: size };
  }
  return { values };
}

function parseSize(text: string | undefined): number | undefined {
  const n = Number(text);
  return text && Number.isInteger(n) && n >= 1 && n <= MAX_SIZE ? n : undefined;
}

function parseActivation(text: string): Activation | undefined {
  const name = text.trim().toLowerCase().replace(/[\s_]+/g, '-');
  const alias = name === 'none' || name === 'identity' ? 'linear' : name === 'leakyrelu' ? 'leaky-relu' : name;
  return (ACTIVATIONS as readonly string[]).includes(alias) ? (alias as Activation) : undefined;
}

function words(text: string | undefined): string[] | undefined {
  const list = text?.split(/\s+/).filter(Boolean);
  return list?.length ? list : undefined;
}
