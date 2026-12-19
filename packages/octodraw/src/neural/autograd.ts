// The computational graph behind `nn compute`: values forward, gradients back
// (reverse-mode, as in the book's chapter 9). Pure, no DOM.

export const COMPUTE_OPS = ['add', 'sub', 'mul', 'div', 'relu', 'max', 'exp', 'log', 'sigmoid', 'tanh', 'neg'] as const;
export type ComputeOp = (typeof COMPUTE_OPS)[number];

export interface ComputeNode {
  name: string;
  /** Undefined for an input (a value written as a number). */
  op?: ComputeOp;
  /** Names of the nodes it takes (numbers written inline become constant nodes). */
  args: string[];
  /** Inputs only. */
  value?: number;
  /** 1-based source line. */
  line: number;
  /** Made from a number written inside an expression. */
  constant?: boolean;
}

export interface ComputeResult {
  /** Nodes in evaluation order (every node after the ones it takes). */
  order: string[];
  values: Map<string, number>;
  /** d(output)/d(node); empty without a backward pass. */
  grads: Map<string, number>;
  /** Per edge `${arg}>${node}`: the local derivative and the gradient it carries back. */
  edges: Map<string, { local: number; grad: number }>;
  /** Longest path from an input. */
  depth: Map<string, number>;
  /** Problems found while evaluating (unknown names, cycles). */
  problems: { name: string; message: string }[];
}

/** The nodes' values, and with `backward` the gradients from that node (seeded with `seed`). */
export function evaluateGraph(nodes: Map<string, ComputeNode>, backward?: { from: string; seed: number }): ComputeResult {
  const problems: ComputeResult['problems'] = [];
  const order: string[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (name: string): boolean => {
    const s = state.get(name);
    if (s === 'done') return true;
    if (s === 'visiting') {
      problems.push({ name, message: `'${name}' depends on itself` });
      return false;
    }
    const node = nodes.get(name);
    if (!node) return false;
    state.set(name, 'visiting');
    let ok = true;
    for (const arg of node.args) {
      if (!nodes.has(arg)) {
        problems.push({ name, message: `'${arg}' isn't defined` });
        ok = false;
      } else if (!visit(arg)) ok = false;
    }
    state.set(name, 'done');
    if (ok) order.push(name);
    return ok;
  };
  for (const name of nodes.keys()) visit(name);

  const values = new Map<string, number>();
  const depth = new Map<string, number>();
  for (const name of order) {
    const node = nodes.get(name)!;
    const args = node.args.map((a) => values.get(a)!);
    values.set(name, node.op ? forward(node.op, args) : (node.value ?? 0));
    depth.set(name, node.args.length ? Math.max(...node.args.map((a) => depth.get(a)! + 1)) : 0);
  }

  const grads = new Map<string, number>();
  const edges = new Map<string, { local: number; grad: number }>();
  if (backward && values.has(backward.from)) {
    grads.set(backward.from, backward.seed);
    for (let k = order.length - 1; k >= 0; k--) {
      const name = order[k]!;
      const node = nodes.get(name)!;
      const g = grads.get(name);
      if (g === undefined || !node.op) continue;
      const locals = localDerivatives(node.op, node.args.map((a) => values.get(a)!), values.get(name)!);
      node.args.forEach((arg, i) => {
        const carried = g * locals[i]!;
        edges.set(`${arg}>${name}`, { local: locals[i]!, grad: carried });
        grads.set(arg, (grads.get(arg) ?? 0) + carried);
      });
    }
  }
  return { order, values, grads, edges, depth, problems };
}

function forward(op: ComputeOp, a: number[]): number {
  switch (op) {
    case 'add':
      return a.reduce((s, v) => s + v, 0);
    case 'sub':
      return a[0]! - a.slice(1).reduce((s, v) => s + v, 0);
    case 'mul':
      return a.reduce((s, v) => s * v, 1);
    case 'div':
      return a[0]! / a[1]!;
    case 'relu':
      return Math.max(0, a[0]!);
    case 'max':
      return Math.max(...a);
    case 'exp':
      return Math.exp(a[0]!);
    case 'log':
      return Math.log(a[0]!);
    case 'sigmoid':
      return 1 / (1 + Math.exp(-a[0]!));
    case 'tanh':
      return Math.tanh(a[0]!);
    case 'neg':
      return -a[0]!;
  }
}

/** ∂(node)/∂(each arg), given the args' values and the node's own value. */
export function localDerivatives(op: ComputeOp, a: number[], out: number): number[] {
  switch (op) {
    case 'add':
      return a.map(() => 1);
    case 'sub':
      return a.map((_, i) => (i === 0 ? 1 : -1));
    case 'mul':
      return a.map((_, i) => a.reduce((p, v, j) => (j === i ? p : p * v), 1));
    case 'div':
      return [1 / a[1]!, -a[0]! / (a[1]! * a[1]!)];
    case 'relu':
      return [a[0]! > 0 ? 1 : 0];
    case 'max': {
      const top = a.indexOf(Math.max(...a));
      return a.map((_, i) => (i === top ? 1 : 0));
    }
    case 'exp':
      return [out];
    case 'log':
      return [1 / a[0]!];
    case 'sigmoid':
      return [out * (1 - out)];
    case 'tanh':
      return [1 - out * out];
    case 'neg':
      return [-1];
  }
}

export const OP_SYMBOL: Record<ComputeOp, string> = { add: '+', sub: '−', mul: '×', div: '÷', relu: 'ReLU', max: 'max', exp: 'exp', log: 'log', sigmoid: 'σ', tanh: 'tanh', neg: '−x' };

const FUNCTIONS: Record<string, ComputeOp> = { relu: 'relu', max: 'max', exp: 'exp', log: 'log', ln: 'log', sigmoid: 'sigmoid', tanh: 'tanh' };

/**
 * Parses the right-hand side of `name = …`: a number (an input), `a op b op c`
 * with one operator (+ − * × / ÷), or `f(a)` / `max(a, b)`. Operands are names or
 * numbers. Returns the op and operands, or an error message.
 */
export function parseExpression(text: string): { value: number } | { op: ComputeOp; args: string[] } | { error: string } {
  const t = text.trim().replace(/−/g, '-');
  if (!t) return { error: 'Write a value or an expression after =' };
  const number = Number(t);
  if (/^-?\d*\.?\d+(e-?\d+)?$/i.test(t) && Number.isFinite(number)) return { value: number };
  const call = /^([a-z]\w*)\s*\((.*)\)$/i.exec(t);
  if (call) {
    const op = FUNCTIONS[call[1]!.toLowerCase()];
    if (!op) return { error: `Unknown function '${call[1]}'. Use: ${Object.keys(FUNCTIONS).join(', ')}` };
    const args = call[2]!.split(',').map((a) => a.trim()).filter(Boolean);
    if (!args.length) return { error: `${call[1]} needs an argument` };
    if (op !== 'max' && args.length !== 1) return { error: `${call[1]} takes one argument` };
    if (args.some((a) => !isOperand(a))) return { error: 'Arguments are names or numbers' };
    return { op, args };
  }
  if (t.startsWith('-') && isOperand(t.slice(1).trim()) && !/^\d/.test(t.slice(1).trim())) return { op: 'neg', args: [t.slice(1).trim()] };
  const parts = t.split(/\s*([+*×/÷]|\s-\s)\s*/).map((p) => p.trim());
  if (parts.length < 3) return { error: `Can't read '${text.trim()}'. Write e.g. x * w, a + b + c, relu(s)` };
  const operands = parts.filter((_, i) => i % 2 === 0);
  const ops = new Set(parts.filter((_, i) => i % 2 === 1).map((o) => (o === '×' ? '*' : o === '÷' ? '/' : o.trim())));
  if (ops.size > 1) return { error: 'Use one kind of operator per line; put each step on its own line' };
  if (operands.some((a) => !isOperand(a))) return { error: 'Operands are names or numbers' };
  const op = [...ops][0]!;
  if (op === '/' && operands.length !== 2) return { error: 'Divide two things at a time' };
  return { op: op === '+' ? 'add' : op === '-' ? 'sub' : op === '*' ? 'mul' : 'div', args: operands };
}

function isOperand(text: string): boolean {
  return /^[a-z_][\w.']*$/i.test(text) || (/^-?\d*\.?\d+$/.test(text) && Number.isFinite(Number(text)));
}
