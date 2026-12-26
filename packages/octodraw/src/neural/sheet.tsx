import type { NeuralItem } from '../canvas/model';
import type { Theme } from '../theme/tokens';
import { ACTIVATION_LABEL, activate, formatNumber } from './math';

/**
 * A by-hand worksheet: Z = X·W + b, then the activation, laid out the way it's
 * worked on paper — W (with b under it) on top, X on the left, each answer where
 * its row of X meets its column of W. Readers click an answer to see the sum written
 * out, step through the answers one by one, or practise: type each answer and
 * see whether it's right. How a reader is using it (`SheetView`) is the reader's
 * own and never part of the document, so it works on read-only and published canvases.
 *
 * Stored on the piece: `size` = rows of X, `cols` = inputs, `outs` = outputs,
 * `values` = X, `weights` = W (inputs × outputs, as the book shapes it), `biases` = b.
 */

export type SheetMode = 'show' | 'step' | 'practice';
export type SheetGrid = 'z' | 'h';

export interface SheetView {
  mode: SheetMode;
  /** The answer cell being explained. */
  focus?: { grid: SheetGrid; r: number; c: number };
  /** Step mode: how many answers are revealed (Z first, row by row, then the activation). */
  step: number;
  /** Practice mode: what the reader typed, by `grid|r|c`. */
  answers: Record<string, number>;
}

export const SHEET_MAX = 6;
export const emptySheetView = (): SheetView => ({ mode: 'show', step: 0, answers: {} });

const CW = 46;
const CH = 30;
const PAD = 18;
const GAP = 28;
const HEADER = 66;
const FOOTER = 70;

export function sheetDims(item: Pick<NeuralItem, 'size' | 'cols' | 'outs'>): { m: number; k: number; n: number } {
  const clamp = (v: number | undefined) => Math.min(SHEET_MAX, Math.max(1, Math.round(v ?? 1)));
  return { m: clamp(item.size), k: clamp(item.cols ?? 3), n: clamp(item.outs ?? 2) };
}

const hasActivation = (item: Pick<NeuralItem, 'activation'>) => !!item.activation && item.activation !== 'linear';

/** Where each grid sits (piece units, unscaled). */
export function sheetLayout(item: Pick<NeuralItem, 'size' | 'cols' | 'outs' | 'activation'>) {
  const { m, k, n } = sheetDims(item);
  const act = hasActivation(item);
  const left = PAD + 22;
  const leftW = Math.max(k * CW, 60);
  const right = left + leftW + GAP;
  const W = { x: right, y: HEADER };
  const b = { x: right, y: HEADER + k * CH + 8 };
  const rowsY = b.y + CH + GAP;
  const X = { x: left + leftW - k * CW, y: rowsY };
  const Z = { x: right, y: rowsY };
  const H = { x: right + n * CW + GAP + 30, y: rowsY };
  const w = (act ? H.x + n * CW : Z.x + n * CW) + PAD + 24;
  const h = rowsY + m * CH + FOOTER;
  return { m, k, n, act, W, b, X, Z, H, w: Math.max(w, 380), h };
}

export const sheetSize = (item: Pick<NeuralItem, 'size' | 'cols' | 'outs' | 'activation'>) => {
  const { w, h } = sheetLayout(item);
  return { w, h };
};

type Grid = (number | null)[][];

/** X, W, b as typed (null where empty) and the answers Z and H (null when an input they need is empty). */
export function sheetCompute(item: NeuralItem): { X: Grid; W: Grid; b: (number | null)[]; Z: Grid; H: Grid } {
  const { m, k, n } = sheetDims(item);
  const xs = (item.values as Grid | undefined) ?? [];
  const ws = item.weights ?? [];
  const bs = item.biases ?? [];
  const X = Array.from({ length: m }, (_, r) => Array.from({ length: k }, (_, c) => xs[r]?.[c] ?? null));
  const W = Array.from({ length: k }, (_, r) => Array.from({ length: n }, (_, c) => ws[r]?.[c] ?? null));
  const b = Array.from({ length: n }, (_, c) => bs[c] ?? null);
  const Z = X.map((row) =>
    Array.from({ length: n }, (_, c) => {
      let sum = 0;
      for (let i = 0; i < k; i++) {
        const x = row[i];
        const w = W[i]![c];
        if (x === null || x === undefined || w === null || w === undefined) return null;
        sum += x * w;
      }
      return sum + (b[c] ?? 0);
    }),
  );
  const H = Z.map((row) => {
    if (!hasActivation(item)) return row.map(() => null);
    if (row.some((v) => v === null)) return row.map(() => null);
    return activate(item.activation, row as number[]);
  });
  return { X, W, b, Z, H };
}

/** The answer cells in the order step mode reveals them. */
export function sheetOrder(item: NeuralItem): { grid: SheetGrid; r: number; c: number }[] {
  const { m, n, act } = sheetLayout(item);
  const out: { grid: SheetGrid; r: number; c: number }[] = [];
  for (let r = 0; r < m; r++) for (let c = 0; c < n; c++) out.push({ grid: 'z', r, c });
  if (act) for (let r = 0; r < m; r++) for (let c = 0; c < n; c++) out.push({ grid: 'h', r, c });
  return out;
}

const sub = (n: number) => String(n).replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'[Number(d)]!);
const num = (v: number | null | undefined) => (v === null || v === undefined ? '?' : formatNumber(v));
const factor = (v: number | null | undefined) => (v !== null && v !== undefined && v < 0 ? `(${num(v)})` : num(v));

/** Whether a typed answer counts as right (answers with decimals are checked to about 2 places). */
export function answerIsRight(typed: number, correct: number): boolean {
  return Math.abs(typed - correct) <= 0.006 + 0.002 * Math.abs(correct);
}

/** The sum behind an answer, written out: z₁₂ = 2·1 + 0·3 + (−1)·1 + 1 = 2. `hide` leaves the result as ?. */
export function sheetExplain(item: NeuralItem, focus: { grid: SheetGrid; r: number; c: number }, hide = false): string {
  const { X, W, b, Z, H } = sheetCompute(item);
  const { r, c, grid } = focus;
  const name = `${sub(r + 1)}${sub(c + 1)}`;
  if (grid === 'z') {
    const terms = X[r]!.map((x, i) => `${factor(x)}·${factor(W[i]![c])}`);
    const bias = b[c];
    const withBias = `${terms.join(' + ')} + ${factor(bias)}`;
    return `z${name} = row ${r + 1} of X · column ${c + 1} of W + b${sub(c + 1)} = ${withBias} = ${hide ? '?' : num(Z[r]![c])}`;
  }
  const z = Z[r]![c] ?? null;
  const out = hide ? '?' : num(H[r]![c]);
  switch (item.activation) {
    case 'relu':
      return `h${name} = ReLU(z${name}) = max(0, ${num(z)}) = ${out}`;
    case 'leaky-relu':
      return `h${name} = Leaky ReLU(z${name}) = ${z !== null && z > 0 ? num(z) : `0.01 · ${factor(z)}`} = ${out}`;
    case 'step':
      return `h${name} = step(z${name}) = ${z !== null && z > 0 ? `${num(z)} > 0 → 1` : `${num(z)} ≤ 0 → 0`}`;
    case 'sigmoid':
      return `h${name} = σ(z${name}) = 1 / (1 + e^(−${factor(z)})) = ${out}`;
    case 'tanh':
      return `h${name} = tanh(z${name}) = tanh(${num(z)}) = ${out}`;
    case 'softmax':
      return `h${name} = e^z${name} / Σ e^z over row ${r + 1} = e^${factor(z)} / (${Z[r]!.map((v) => `e^${factor(v)}`).join(' + ')}) = ${out}`;
    default:
      return '';
  }
}

/** A new worksheet with small whole numbers, ready to work by hand. */
export function sheetDefaults(): Partial<NeuralItem> {
  return {
    size: 2,
    cols: 3,
    outs: 2,
    activation: 'relu',
    values: [
      [1, 2, -1],
      [0, 1, 3],
    ],
    weights: [
      [1, -1],
      [0, 2],
      [2, 1],
    ],
    biases: [-1, 0],
  };
}

/** New small whole numbers (−2…3) for X, W and b, easy to multiply in your head. Seeded. */
export function sheetNumbers(item: Pick<NeuralItem, 'size' | 'cols' | 'outs'>, seed: number): Partial<NeuralItem> {
  const { m, k, n } = sheetDims(item);
  let a = seed >>> 0 || 1;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * 6) - 2;
  };
  const grid = (rows: number, cols: number) => Array.from({ length: rows }, () => Array.from({ length: cols }, next));
  return { values: grid(m, k), weights: grid(k, n), biases: grid(1, n)[0]! };
}

/** A long sum on two lines: what it is, then the working (`= …`). */
function footerLines(text: string, fit: number): string[] {
  if (text.length <= fit) return [text];
  const parts = text.split(' = ');
  if (parts.length < 3) return [text];
  return [parts.slice(0, 2).join(' = '), `= ${parts.slice(2).join(' = ')}`];
}

const answerKey = (grid: SheetGrid, r: number, c: number) => `${grid}|${r}|${c}`;

export function SheetSvg({ item, theme, view = emptySheetView(), editable }: { item: NeuralItem; theme: Theme; view?: SheetView; editable?: boolean }) {
  const L = sheetLayout(item);
  const { X, W, b, Z, H } = sheetCompute(item);
  const order = sheetOrder(item);
  const focus = view.focus;
  const revealed = (grid: SheetGrid, r: number, c: number) => {
    if (view.mode !== 'step') return true;
    const at = order.findIndex((o) => o.grid === grid && o.r === r && o.c === c);
    return at < view.step;
  };
  // What the focused answer reads from.
  const usesX = (r: number) => focus?.grid === 'z' && focus.r === r;
  const usesW = (c: number) => focus?.grid === 'z' && focus.c === c;
  const usesZ = (r: number, c: number) => (focus?.grid === 'h' && focus.r === r && (item.activation === 'softmax' || focus.c === c)) || (focus?.grid === 'z' && focus.r === r && focus.c === c);
  const accent = theme.color.accent;
  const right = '#1f9d55';
  const wrong = '#d64545';
  const font = theme.font.mono;

  const cell = (x: number, y: number, text: string, opts: { key?: string; edit?: string; answer?: string; lit?: boolean; strong?: boolean; color?: string; muted?: boolean; ring?: string }) => (
    <g key={opts.key ?? `${x}|${y}`} data-nn-cell={opts.edit} data-nn-sheet={opts.answer} style={opts.edit ? { cursor: 'text' } : opts.answer ? { cursor: 'pointer' } : undefined}>
      <rect
        x={x + 2}
        y={y + 2}
        width={CW - 4}
        height={CH - 4}
        rx={5}
        fill={opts.lit ? theme.color.hover : opts.answer ? theme.color.canvas : 'transparent'}
        stroke={opts.ring ?? (opts.answer ? theme.color.border : 'none')}
        strokeWidth={opts.ring ? 2 : 1}
        className={opts.edit ? 'occ-nn-cell' : undefined}
      />
      <text x={x + CW / 2} y={y + CH / 2} dy="0.35em" textAnchor="middle" fontFamily={font} fontSize={12.5} fontWeight={opts.strong ? 600 : 400} fill={opts.color ?? (opts.muted ? theme.color.textMuted : theme.color.text)}>
        {text}
      </text>
    </g>
  );
  const bracket = (x: number, y: number, cols: number, rows: number) => (
    <g stroke={theme.color.textMuted} strokeWidth={1.4} fill="none">
      <path d={`M${x + 6} ${y} H${x} V${y + rows * CH} H${x + 6}`} />
      <path d={`M${x + cols * CW - 6} ${y} H${x + cols * CW} V${y + rows * CH} H${x + cols * CW - 6}`} />
    </g>
  );
  const label = (x: number, y: number, text: string, anchor: 'start' | 'end' | 'middle' = 'end') => (
    <text x={x} y={y} dy="0.35em" textAnchor={anchor} fontFamily={theme.font.sans} fontSize={12} fontWeight={600} fill={theme.color.textMuted}>
      {text}
    </text>
  );
  const answerCell = (grid: SheetGrid, x: number, y: number, r: number, c: number, value: number | null) => {
    const key = answerKey(grid, r, c);
    const focused = focus?.grid === grid && focus.r === r && focus.c === c;
    if (view.mode === 'practice') {
      const typed = view.answers[key];
      const ok = typed !== undefined && value !== null && answerIsRight(typed, value);
      return cell(x, y, typed === undefined ? '?' : formatNumber(typed, 3), { key, answer: `${item.id}|${grid}|${r}|${c}`, ring: typed !== undefined ? (ok ? right : wrong) : focused ? accent : undefined, color: typed === undefined ? theme.color.textMuted : ok ? right : wrong, strong: typed !== undefined });
    }
    const shown = revealed(grid, r, c);
    return cell(x, y, shown ? num(value === null ? null : Number(value.toFixed(3))) : '', { key, answer: `${item.id}|${grid}|${r}|${c}`, ring: focused ? accent : undefined, strong: true, lit: !focused && usesZ(r, c) && grid === 'z' });
  };

  // Header: title, then the mode switch and the step controls.
  const modes: [SheetMode, string][] = [
    ['show', 'Answers'],
    ['step', 'Step'],
    ['practice', 'Practice'],
  ];
  const btn = (x: number, w: number, text: string, action: string, pressed = false, disabled = false) => (
    <g key={action} data-nn-sheet={disabled ? undefined : `${item.id}|${action}`} style={{ cursor: disabled ? 'default' : 'pointer' }} opacity={disabled ? 0.4 : 1}>
      <rect x={x} y={32} width={w} height={22} rx={11} fill={pressed ? theme.color.text : theme.color.canvas} stroke={pressed ? theme.color.text : theme.color.border} />
      <text x={x + w / 2} y={43} dy="0.35em" textAnchor="middle" fontFamily={theme.font.sans} fontSize={11.5} fontWeight={500} fill={pressed ? theme.color.canvas : theme.color.text}>
        {text}
      </text>
    </g>
  );
  let bx = PAD;
  const header = modes.map(([mode, text]) => {
    const w = text.length * 6.6 + 22;
    const el = btn(bx, w, text, `mode|${mode}`, view.mode === mode);
    bx += w + 6;
    return el;
  });
  if (view.mode === 'step') {
    bx += 8;
    header.push(btn(bx, 30, '◀', 'step|back', false, view.step <= 0));
    bx += 36;
    header.push(btn(bx, 56, 'Next ▶', 'step|next', false, view.step >= order.length));
    bx += 62;
  }
  if (view.mode === 'practice') {
    bx += 8;
    header.push(btn(bx, 58, 'Reveal', 'mode|show'));
    header.push(btn(bx + 64, 52, 'Retry', 'practice|reset'));
  }

  // Footer: the focused sum, or what to do next.
  let footer: string;
  let footerColor = theme.color.textMuted;
  if (view.mode === 'practice') {
    const total = order.length;
    const got = order.filter((o) => {
      const typed = view.answers[answerKey(o.grid, o.r, o.c)];
      const v = (o.grid === 'z' ? Z : H)[o.r]![o.c];
      return typed !== undefined && v !== null && v !== undefined && answerIsRight(typed, v);
    }).length;
    footer = focus ? sheetExplain(item, focus, true) : got === total ? `All ${total} right. Well done!` : `Click a ? and type its answer · ${got} of ${total} right`;
    if (got === total && !focus) footerColor = right;
  } else if (focus) footer = sheetExplain(item, focus);
  else footer = view.mode === 'step' ? 'Press Next ▶ to work out the answers one by one' : 'Click an answer to see how it is worked out';

  const actLabel = hasActivation(item) ? ACTIVATION_LABEL[item.activation!] : '';
  return (
    <g>
      <rect x={0.5} y={0.5} width={L.w - 1} height={L.h - 1} rx={12} fill={theme.color.canvas} stroke={theme.color.border} />
      <text x={PAD} y={20} fontFamily={theme.font.sans} fontSize={13} fontWeight={600} fill={theme.color.text}>
        {item.name || (hasActivation(item) ? `${actLabel}(X·W + b) by hand` : 'X·W + b by hand')}
      </text>
      {header}

      {/* W and b on top */}
      {label(L.W.x - 10, L.W.y + (L.k * CH) / 2, 'W')}
      {W.map((row, r) => row.map((v, c) => cell(L.W.x + c * CW, L.W.y + r * CH, num(v), { key: `W${r}${c}`, edit: editable ? `${item.id}|W|${r}|${c}` : undefined, lit: usesW(c) })))}
      {bracket(L.W.x, L.W.y, L.n, L.k)}
      {label(L.b.x - 10, L.b.y + CH / 2, '+ b')}
      {b.map((v, c) => cell(L.b.x + c * CW, L.b.y, num(v), { key: `b${c}`, edit: editable ? `${item.id}|b|0|${c}` : undefined, lit: usesW(c) }))}
      {bracket(L.b.x, L.b.y, L.n, 1)}

      {/* X on the left */}
      {label(L.X.x - 10, L.X.y + (L.m * CH) / 2, 'X')}
      {X.map((row, r) => row.map((v, c) => cell(L.X.x + c * CW, L.X.y + r * CH, num(v), { key: `X${r}${c}`, edit: editable ? `${item.id}|m|${r}|${c}` : undefined, lit: usesX(r) })))}
      {bracket(L.X.x, L.X.y, L.k, L.m)}

      {/* The answers where they meet */}
      {label(L.Z.x + (L.n * CW) / 2, L.Z.y - 12, 'Z', 'middle')}
      {Z.map((row, r) => row.map((v, c) => answerCell('z', L.Z.x + c * CW, L.Z.y + r * CH, r, c, v)))}
      {bracket(L.Z.x, L.Z.y, L.n, L.m)}

      {L.act && (
        <>
          <text x={L.Z.x + L.n * CW + (GAP + 30) / 2} y={L.Z.y + (L.m * CH) / 2} dy="0.35em" textAnchor="middle" fontFamily={theme.font.sans} fontSize={11} fill={theme.color.textMuted}>
            →
          </text>
          {label(L.H.x + (L.n * CW) / 2, L.H.y - 12, `${actLabel}(Z)`, 'middle')}
          {H.map((row, r) => row.map((v, c) => answerCell('h', L.H.x + c * CW, L.H.y + r * CH, r, c, v)))}
          {bracket(L.H.x, L.H.y, L.n, L.m)}
        </>
      )}

      {/* Shapes, so the row-meets-column rule is visible */}
      <text x={L.X.x + L.k * CW + 4} y={L.X.y + L.m * CH + 10} fontFamily={theme.font.sans} fontSize={10} fill={theme.color.textMuted}>
        {L.m}×{L.k}
      </text>
      <text x={L.W.x + L.n * CW + 4} y={L.W.y + L.k * CH + 2} fontFamily={theme.font.sans} fontSize={10} fill={theme.color.textMuted}>
        {L.k}×{L.n}
      </text>
      <text x={L.Z.x + L.n * CW + 4} y={L.Z.y + L.m * CH + 10} fontFamily={theme.font.sans} fontSize={10} fill={theme.color.textMuted}>
        {L.m}×{L.n}
      </text>

      {footerLines(footer, (L.w - 2 * PAD) / 7.3).map((line, i, all) => (
        <text key={i} x={PAD} y={L.h - (all.length === 1 ? 26 : 38 - i * 18)} fontFamily={theme.font.mono} fontSize={12} fill={footerColor}>
          {line}
        </text>
      ))}
    </g>
  );
}

/** The reader's view after clicking `action` (`mode|…`, `step|…`, `practice|reset`, or an answer `z|r|c`). Undefined: open the answer editor. */
export function sheetAction(item: NeuralItem, view: SheetView, action: string): SheetView | 'answer' {
  const [kind, a, b] = action.split('|') as [string, string, string];
  const order = sheetOrder(item);
  if (kind === 'mode') return { ...view, mode: a as SheetMode, focus: undefined, step: a === 'step' ? 0 : view.step };
  if (kind === 'step') {
    const step = Math.max(0, Math.min(order.length, view.step + (a === 'next' ? 1 : -1)));
    return { ...view, step, focus: step > 0 ? order[step - 1] : undefined };
  }
  if (kind === 'practice') return { ...view, answers: {}, focus: undefined };
  const focus = { grid: kind as SheetGrid, r: Number(a), c: Number(b) };
  if (view.mode === 'practice') return 'answer';
  if (view.mode === 'step') {
    // Clicking the next hidden answer reveals it; a revealed one is explained.
    const at = order.findIndex((o) => o.grid === focus.grid && o.r === focus.r && o.c === focus.c);
    if (at >= view.step) return { ...view, step: at + 1, focus };
  }
  const same = view.focus && view.focus.grid === focus.grid && view.focus.r === focus.r && view.focus.c === focus.c;
  return { ...view, focus: same ? undefined : focus };
}

/** The reader typed `value` for answer `grid|r|c` (undefined clears it). */
export function sheetAnswer(view: SheetView, key: string, value: number | undefined): SheetView {
  const answers = { ...view.answers };
  if (value === undefined) delete answers[key];
  else answers[key] = value;
  const [grid, r, c] = key.split('|') as [SheetGrid, string, string];
  return { ...view, answers, focus: { grid, r: Number(r), c: Number(c) } };
}
