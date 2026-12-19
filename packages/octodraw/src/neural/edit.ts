import { stripComment } from '../dsl/parse';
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
