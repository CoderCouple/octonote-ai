import { stripComment } from '../dsl/parse';
import type { Activation } from './model';
import { parseNeural } from './parse';

// Source rewrites for neural figures: the text is changed in place (one line
// added), so comments and the author's formatting stay.

/**
 * What dropping a neural tile on a neural figure does to that figure's code:
 * a Layer on a network adds a hidden layer before the output, a Set on a batch
 * adds a set. Undefined when the tile doesn't merge (it becomes its own figure).
 */
export function dropTileOnNeural(target: string, tileId: string): string | undefined {
  const doc = parseNeural(target);
  const component = doc.body?.component;
  if (tileId === 'nn-layer' && component === 'network') return addHiddenLayer(target);
  if (tileId === 'nn-set' && component === 'batch') return addSet(target);
  if (tileId === 'nn-dropout' && component === 'network') return addDropout(target);
  return undefined;
}

/** Adds `dense Hidden N [size: 4, activation: relu]` before the output layer (or at the end). */
export function addHiddenLayer(source: string): string {
  const doc = parseNeural(source);
  if (doc.body?.component !== 'network') return source;
  const names = new Set(doc.body.layers.map((l) => l.name));
  let n = doc.body.layers.filter((l) => l.role === 'hidden').length + 1;
  while (names.has(`Hidden ${n}`)) n++;
  const lines = source.split('\n');
  const output = doc.body.layers.find((l) => l.role === 'output');
  const indent = output ? /^\s*/.exec(lines[output.line - 1] ?? '')![0] : '';
  const line = `${indent}dense Hidden ${n} [size: 4, activation: relu]`;
  if (output) lines.splice(output.line - 1, 0, line);
  else insertAfterLast(lines, line);
  return lines.join('\n');
}

/** Adds `dropout <first hidden layer> [rate: 0.5]` under that layer; undefined when it has one already or there is none. */
export function addDropout(source: string): string | undefined {
  const doc = parseNeural(source);
  if (doc.body?.component !== 'network') return undefined;
  const layer = doc.body.layers.find((l) => l.role === 'hidden' && !l.dropout);
  if (!layer) return undefined;
  const lines = source.split('\n');
  const indent = /^\s*/.exec(lines[layer.line - 1] ?? '')![0];
  lines.splice(layer.line, 0, `${indent}dropout ${layer.name} [rate: 0.5]`);
  return lines.join('\n');
}

/** Adds a set to a batch, a copy of the last one (or zeros of the batch's width). */
export function addSet(source: string): string {
  const doc = parseNeural(source);
  if (doc.body?.component !== 'batch') return source;
  const lines = source.split('\n');
  let last = -1;
  lines.forEach((l, i) => {
    if (/^\s*set\s/.test(stripComment(l))) last = i;
  });
  if (last >= 0) {
    const copy = stripComment(lines[last]!).replace(/\s*\[.*\]\s*$/, '').trimEnd();
    lines.splice(last + 1, 0, copy);
  } else {
    insertAfterLast(lines, `set ${Array.from({ length: doc.body.inputs.cols }, () => 0).join(', ')}`);
  }
  return lines.join('\n');
}

/** Appends after the last non-blank line. */
function insertAfterLast(lines: string[], line: string) {
  let end = lines.length;
  while (end > 0 && !lines[end - 1]!.trim()) end--;
  lines.splice(end, 0, line);
}

// --- Toolbar edits -----------------------------------------------------------

export type NeuralEdit =
  | { kind: 'layer-size'; layer: string; size: number }
  | { kind: 'layer-activation'; layer: string; activation?: Activation }
  | { kind: 'remove-layer'; layer: string }
  | { kind: 'add-layer' }
  /** Inputs of a neuron, layer or set; columns of a batch. */
  | { kind: 'inputs'; count: number }
  /** Neurons of a layer, or of a batch's weights. */
  | { kind: 'neurons'; count: number }
  | { kind: 'activation'; activation?: Activation }
  /** Sets in a batch. */
  | { kind: 'sets'; count: number };

/** One toolbar change as a code rewrite; the source unchanged when it doesn't apply. */
export function applyNeuralEdit(source: string, edit: NeuralEdit): string {
  const doc = parseNeural(source);
  const body = doc.body;
  if (!body) return source;
  const lines = source.split('\n');
  const done = () => lines.join('\n');

  if (edit.kind === 'add-layer') return body.component === 'network' ? addHiddenLayer(source) : source;
  if (edit.kind === 'layer-size' || edit.kind === 'layer-activation' || edit.kind === 'remove-layer') {
    if (body.component !== 'network') return source;
    const layer = body.layers.find((l) => l.name === edit.layer);
    if (!layer) return source;
    const i = layer.line - 1;
    if (edit.kind === 'layer-size') lines[i] = setProp(lines[i]!, 'size', String(Math.max(1, Math.round(edit.size))));
    else if (edit.kind === 'layer-activation') lines[i] = setProp(lines[i]!, 'activation', edit.activation);
    else {
      const mentions = new RegExp(`^\\s*(dropout\\s+${escape(layer.name)}(\\s|\\[|$)|highlight\\s+${escape(layer.name)}\\.)`);
      return lines.filter((l, k) => k !== i && !mentions.test(stripComment(l))).join('\n');
    }
    return done();
  }

  if (edit.kind === 'inputs') {
    const count = Math.max(1, Math.round(edit.count));
    if (body.component === 'batch') {
      for (const k of keywordLines(lines, 'set')) lines[k] = resizeNumbers(lines[k]!, 'set', count);
      for (const k of keywordLines(lines, 'sets')) lines[k] = setProp(lines[k]!, 'inputs', String(count));
      for (const k of rowsAfter(lines, 'inputs')) lines[k] = resizeRow(lines[k]!, count);
      for (const k of rowsAfter(lines, 'weights')) lines[k] = resizeRow(lines[k]!, count);
      return done();
    }
    const at = keywordLines(lines, 'inputs')[0];
    if (at === undefined) insertAfterHeader(lines, `inputs ${count}`);
    else if (/^\s*inputs\s+\d+\s*(\[|$)/.test(stripComment(lines[at]!))) lines[at] = lines[at]!.replace(/(inputs\s+)\d+/, `$1${count}`);
    else lines[at] = resizeNumbers(lines[at]!, 'inputs', count);
    if (body.component === 'neuron') for (const k of keywordLines(lines, 'weights')) lines[k] = resizeNumbers(lines[k]!, 'weights', count);
    if (body.component === 'layer') for (const k of rowsAfter(lines, 'weights')) lines[k] = resizeRow(lines[k]!, count);
    return done();
  }

  if (edit.kind === 'neurons') {
    const count = Math.max(1, Math.round(edit.count));
    if (body.component !== 'layer' && body.component !== 'batch') return source;
    const rows = rowsAfter(lines, 'weights');
    if (rows.length) {
      const width = parseNumbersLoose(lines[rows[0]!]!).length;
      if (count < rows.length) lines.splice(rows[count]!, rows.length - count);
      else {
        const indent = /^\s*/.exec(lines[rows[rows.length - 1]!]!)![0];
        lines.splice(rows[rows.length - 1]! + 1, 0, ...Array.from({ length: count - rows.length }, () => `${indent}${Array.from({ length: width }, () => 0).join(', ')}`));
      }
    }
    for (const k of keywordLines(lines, 'biases')) lines[k] = resizeNumbers(lines[k]!, 'biases', count);
    if (body.component === 'layer') {
      const at = keywordLines(lines, 'neurons')[0];
      if (at !== undefined) lines[at] = lines[at]!.replace(/(neurons\s+)\d+/, `$1${count}`);
      else if (!rows.length) insertAfterLast(lines, `neurons ${count}`);
    }
    return done();
  }

  if (edit.kind === 'activation') {
    if (body.component === 'layer') {
      const at = keywordLines(lines, 'neurons')[0];
      if (at !== undefined) lines[at] = setProp(lines[at]!, 'activation', edit.activation);
      else if (edit.activation) insertAfterLast(lines, `neurons ${body.layers[1]!.size} [activation: ${edit.activation}]`);
      return done();
    }
    if (body.component === 'neuron' || body.component === 'batch') {
      const at = keywordLines(lines, 'activation')[0];
      const line = edit.activation && edit.activation !== 'linear' ? `activation ${edit.activation}` : undefined;
      if (at !== undefined) {
        if (line) lines[at] = lines[at]!.replace(/activation\s+\S+/, line);
        else lines.splice(at, 1);
      } else if (line) insertAfterLast(lines, line);
      return done();
    }
    return source;
  }

  if (edit.kind === 'sets' && body.component === 'batch') {
    const count = Math.max(1, Math.round(edit.count));
    const sets = keywordLines(lines, 'set');
    const shape = keywordLines(lines, 'sets')[0];
    const rows = rowsAfter(lines, 'inputs');
    const resize = (indexes: number[], copy: (last: string) => string) => {
      if (count < indexes.length) lines.splice(indexes[count]!, indexes.length - count);
      else lines.splice(indexes[indexes.length - 1]! + 1, 0, ...Array.from({ length: count - indexes.length }, () => copy(lines[indexes[indexes.length - 1]!]!)));
    };
    if (sets.length) resize(sets, (last) => stripComment(last).replace(/\s*\[.*\]\s*$/, '').trimEnd());
    else if (shape !== undefined) lines[shape] = lines[shape]!.replace(/(sets\s+)\d+/, `$1${count}`);
    else if (rows.length) resize(rows, (last) => stripComment(last).trimEnd());
    else insertAfterLast(lines, `sets ${count} [inputs: ${body.inputs.cols}]`);
    return done();
  }
  return source;
}

/** Sets (or removes, with undefined) `key: value` in a line's trailing `[…]`, keeping any comment. */
export function setProp(line: string, key: string, value: string | undefined): string {
  const code = stripComment(line);
  const comment = line.slice(code.length);
  const trimmed = code.trimEnd();
  const tail = code.slice(trimmed.length);
  const open = trimmed.endsWith(']') ? trimmed.lastIndexOf('[') : -1;
  const head = open >= 0 ? trimmed.slice(0, open).trimEnd() : trimmed;
  const entries = open >= 0 ? trimmed.slice(open + 1, -1).split(',').map((e) => e.trim()).filter(Boolean) : [];
  const at = entries.findIndex((e) => e.split(':')[0]!.trim().toLowerCase() === key);
  if (value === undefined) {
    if (at >= 0) entries.splice(at, 1);
  } else if (at >= 0) entries[at] = `${key}: ${value}`;
  else entries.push(`${key}: ${value}`);
  return `${head}${entries.length ? ` [${entries.join(', ')}]` : ''}${tail}${comment}`;
}

function escape(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Lines (0-based) whose first word is `keyword`. */
function keywordLines(lines: string[], keyword: string): number[] {
  const re = new RegExp(`^\\s*${keyword}(\\s|$)`);
  return lines.flatMap((l, i) => (re.test(stripComment(l)) ? [i] : []));
}

/** The number-row lines under a block keyword (`weights`, `inputs`), including an inline first row. */
function rowsAfter(lines: string[], keyword: string): number[] {
  const at = keywordLines(lines, keyword)[0];
  if (at === undefined) return [];
  const out: number[] = [];
  if (parseNumbersLoose(stripComment(lines[at]!).trim().slice(keyword.length)).length) out.push(at);
  for (let i = at + 1; i < lines.length; i++) {
    const text = stripComment(lines[i]!).trim();
    if (!text || !parseNumbersLoose(text).length || /[a-z]/i.test(text)) break;
    out.push(i);
  }
  return out;
}

function parseNumbersLoose(text: string): number[] {
  const tokens = text.replace(/−/g, '-').split(/[\s,]+/).filter(Boolean);
  const values = tokens.map(Number);
  return tokens.length && values.every(Number.isFinite) ? values : [];
}

/** Pads with 0 or cuts the numbers after `keyword` on a line, keeping `[props]` and comments. */
function resizeNumbers(line: string, keyword: string, count: number): string {
  const code = stripComment(line);
  const comment = line.slice(code.length);
  const m = new RegExp(`^(\\s*${keyword}\\s+)([^\\[]*?)(\\s*\\[.*\\])?(\\s*)$`).exec(code);
  if (!m) return line;
  const values = parseNumbersLoose(m[2]!);
  if (!values.length) return line;
  const next = count <= values.length ? values.slice(0, count) : [...values, ...Array.from({ length: count - values.length }, () => 0)];
  return `${m[1]}${next.join(', ')}${m[3] ?? ''}${m[4]}${comment}`;
}

/** Same for a bare row of numbers (inside a `weights` or `inputs` block). */
function resizeRow(line: string, count: number): string {
  const code = stripComment(line);
  const indent = /^\s*/.exec(code)![0];
  const values = parseNumbersLoose(code);
  if (!values.length) return line;
  const next = count <= values.length ? values.slice(0, count) : [...values, ...Array.from({ length: count - values.length }, () => 0)];
  return `${indent}${next.join(', ')}${line.slice(code.length)}`;
}

/** After the `nn …` line and a `title` line, if any. */
function insertAfterHeader(lines: string[], line: string) {
  let at = lines.findIndex((l) => /^\s*nn(\s|$)/.test(stripComment(l)));
  if (at < 0) at = -1;
  if (/^\s*title(\s|$)/.test(stripComment(lines[at + 1] ?? ''))) at++;
  lines.splice(at + 1, 0, line);
}
