import { ACTIVATION_LABEL } from '../neural/math';
import { ACTIVATIONS, type Activation } from '../neural/model';
import type { NeuralItem } from './model';
import { FILLS, fillPiece, randomParams, squeezePiece, transposeMatrix, unsqueezePiece, type Fill } from '../neural/pieces';
import { ActivationPicker, Stepper } from './NeuralControls';
import { SHEET_MAX, sheetNumbers } from '../neural/sheet';

// Controls right under a selected neural piece: change it in place.

const ROLES = [
  ['input', 'Input'],
  ['hidden', 'Hidden'],
  ['output', 'Output'],
] as const;

export function PieceControls({ item, left, top, inputs, onPatch }: { item: NeuralItem; left: number; top: number; inputs?: number; onPatch: (patch: Partial<NeuralItem>) => void }) {
  const activation = item.activation && item.activation !== 'linear' ? (item.activation as Activation) : undefined;
  return (
    <div className="occ-piece-bar occ-chrome" style={{ left, top }} role="toolbar" aria-label="Change this piece" onPointerDown={(e) => e.stopPropagation()}>
      {item.piece === 'layer' && (
        <>
          <div className="occ-seg" role="group" aria-label="Layer type">
            {ROLES.map(([role, label]) => (
              <button key={role} type="button" aria-pressed={(item.role ?? 'hidden') === role} onClick={() => onPatch({ role, ...(role === 'input' ? { activation: undefined } : !item.activation ? { activation: role === 'output' ? 'softmax' : 'relu' } : {}) })}>
                {label}
              </button>
            ))}
          </div>
          <span className="occ-piece-label">{item.role === 'input' ? 'Inputs' : 'Neurons'}</span>
          <Stepper label={item.role === 'input' ? 'inputs' : 'neurons'} value={item.size} onChange={(size) => onPatch({ size })} />
          {item.role !== 'input' && <ActivationPicker label="Activation" value={activation} onChange={(a) => onPatch({ activation: a })} />}
          <button type="button" className="occ-piece-btn" title={item.params === false ? 'Expand the parameters under the layer' : 'Minimize the parameters under the layer to one line'} onClick={() => onPatch({ params: item.params === false ? undefined : false })}>
            {item.params === false ? `▸ ${item.role === 'input' ? 'x' : 'W & b'}` : `▾ ${item.role === 'input' ? 'x' : 'W & b'}`}
          </button>
          {item.role !== 'input' && (
            <button type="button" className="occ-piece-btn" aria-pressed={!!item.transposed} title="Show Wᵀ (neurons × inputs) instead of W (inputs × neurons)" onClick={() => onPatch({ transposed: item.transposed ? undefined : true, params: undefined })}>
              Wᵀ
            </button>
          )}
          {item.role !== 'input' && !!inputs && (
            <button type="button" className="occ-piece-btn" title="Fill W with small random numbers (0.01 × normal) and b with zeros, as the book starts" onClick={() => onPatch({ ...randomParams(inputs, item.size, Date.now() % 100000), params: undefined })}>
              Random
            </button>
          )}
          {item.role !== 'input' && (item.weights || item.biases) && (
            <button type="button" className="occ-piece-btn" title="Back to symbols (w₁₁, b₁…)" onClick={() => onPatch({ weights: undefined, biases: undefined })}>
              Clear
            </button>
          )}
        </>
      )}
      {item.piece === 'neuron' && (
        <>
          <span className="occ-piece-label">Inputs</span>
          <Stepper label="inputs" value={item.size} onChange={(size) => onPatch({ size })} />
          <span className="occ-piece-label">Drag an Activation onto its output</span>
        </>
      )}
      {item.piece === 'activation' && (
        <>
          <span className="occ-piece-label">Function</span>
          <select className="occ-nn-select" aria-label="Activation function" value={item.activation ?? 'relu'} onChange={(e) => onPatch({ activation: e.target.value as Activation })}>
            {ACTIVATIONS.map((a) => (
              <option key={a} value={a}>
                {ACTIVATION_LABEL[a]}
              </option>
            ))}
          </select>
        </>
      )}
      {item.piece === 'matrix' && (
        <>
          <span className="occ-piece-label">Shape</span>
          <Stepper label="rows (sets)" value={item.size} onChange={(size) => onPatch({ size })} />
          <span className="occ-piece-label">×</span>
          <Stepper label="columns (inputs)" value={item.cols ?? 1} onChange={(cols) => onPatch({ cols })} />
          <FillPicker item={item} onPatch={onPatch} />
          <button type="button" className="occ-piece-btn" title="Transpose (.T): rows become columns" onClick={() => onPatch(transposeMatrix(item))}>
            Transpose
          </button>
          <button
            type="button"
            className="occ-piece-btn"
            disabled={!squeezePiece(item)}
            title={squeezePiece(item) ? `np.squeeze: drop the axis of size 1, giving a vector of shape (${item.size === 1 ? (item.cols ?? 1) : item.size},)` : 'np.squeeze only drops an axis of size 1: make it 1 row or 1 column first'}
            onClick={() => {
              const next = squeezePiece(item);
              if (next) onPatch(next);
            }}
          >
            Squeeze
          </button>
          <ClearValues item={item} onPatch={onPatch} />
        </>
      )}
      {item.piece === 'sheet' && (
        <>
          <span className="occ-piece-label">X</span>
          <Stepper label="rows of X" value={item.size} onChange={(size) => onPatch({ size: Math.min(size, SHEET_MAX) })} />
          <span className="occ-piece-label">×</span>
          <Stepper label="inputs" value={item.cols ?? 3} onChange={(cols) => onPatch({ cols: Math.min(cols, SHEET_MAX) })} />
          <span className="occ-piece-label">W ×</span>
          <Stepper label="outputs" value={item.outs ?? 2} onChange={(outs) => onPatch({ outs: Math.min(outs, SHEET_MAX) })} />
          <ActivationPicker label="Activation" value={item.activation && item.activation !== 'linear' ? item.activation : undefined} onChange={(a) => onPatch({ activation: a })} />
          <button type="button" className="occ-piece-btn" title="New small whole numbers (−2…3) for X, W and b" onClick={() => onPatch(sheetNumbers(item, Date.now() % 100000))}>
            New numbers
          </button>
        </>
      )}
      {item.piece === 'vector' && (
        <>
          <span className="occ-piece-label">Length</span>
          <Stepper label="values" value={item.size} onChange={(size) => onPatch({ size })} />
          <FillPicker item={item} onPatch={onPatch} />
          <button type="button" className="occ-piece-btn" disabled title="A vector of shape (n,) has one axis, so v.T is the same vector. Unsqueeze it to a row or a column first, then transpose that.">
            Transpose
          </button>
          <select
            className="occ-nn-select"
            aria-label="Unsqueeze"
            title="Add an axis of size 1 (np.expand_dims)"
            value=""
            onChange={(e) => {
              const next = unsqueezePiece(item, e.target.value === 'col' ? 1 : 0);
              if (next) onPatch(next);
            }}
          >
            <option value="" disabled>
              Unsqueeze…
            </option>
            <option value="row">Row 1×{item.size} · v[None, :]</option>
            <option value="col">Column {item.size}×1 · v[:, None]</option>
          </select>
          <ClearValues item={item} onPatch={onPatch} />
        </>
      )}
    </div>
  );
}

/** Fills a matrix or vector the way a NumPy call would (random fills get a new seed each time). */
function FillPicker({ item, onPatch }: { item: NeuralItem; onPatch: (patch: Partial<NeuralItem>) => void }) {
  return (
    <select
      className="occ-nn-select"
      aria-label="Fill values"
      title="Fill the values"
      value=""
      onChange={(e) => onPatch(fillPiece(item, e.target.value as Fill, Date.now() % 100000))}
    >
      <option value="" disabled>
        Fill…
      </option>
      {FILLS.filter(([fill]) => fill !== 'eye' || item.piece === 'matrix').map(([fill, call, hint]) => (
        <option key={fill} value={fill} title={hint}>
          {call}
        </option>
      ))}
    </select>
  );
}

function ClearValues({ item, onPatch }: { item: NeuralItem; onPatch: (patch: Partial<NeuralItem>) => void }) {
  if (!item.values) return null;
  return (
    <button type="button" className="occ-piece-btn" title="Back to symbols (x₁, x₂…)" onClick={() => onPatch({ values: undefined })}>
      Clear
    </button>
  );
}

/** The bar beside a picked neuron or connection. */
export function PickBar({ left, top, title, children }: { left: number; top: number; title: string; children: React.ReactNode }) {
  return (
    <div className="occ-piece-bar occ-pick-bar occ-chrome" style={{ left, top }} role="toolbar" aria-label={title} onPointerDown={(e) => e.stopPropagation()}>
      <span className="occ-piece-label">{title}</span>
      {children}
    </div>
  );
}

export const PIECE_CONTROLS_CSS = `
.occ-nn-cell:hover { fill: var(--od-color-hover); }
.occ-nn-cell-editor { position: absolute; z-index: 6; box-sizing: border-box; padding: 0 6px; border: 1.5px solid var(--od-color-accent); border-radius: var(--od-radius-sm); background: var(--od-color-raised); color: var(--od-color-text); font: 12px var(--od-font-mono, ui-monospace, monospace); text-align: center; outline: none; box-shadow: var(--od-shadow-chrome); }
.occ-pick-bar button { height: 26px; padding: 0 9px; border: 1px solid var(--od-color-border); border-radius: var(--od-radius-sm); background: var(--od-color-surface); color: var(--od-color-text); font: inherit; font-size: 12px; cursor: pointer; }
.occ-pick-bar button:hover:not(:disabled) { background: var(--od-color-hover); }
.occ-pick-bar button[aria-pressed="true"] { border-color: var(--od-color-accent); color: var(--od-color-accent); }
.occ-pick-bar button:disabled { opacity: 0.4; cursor: default; }
.occ-piece-bar { position: absolute; z-index: 4; display: flex; align-items: center; gap: 6px; padding: 5px 6px; background: var(--od-color-raised); border: 1px solid var(--od-color-border); border-radius: var(--od-radius-lg); box-shadow: var(--od-shadow-chrome); white-space: nowrap; font-size: 12.5px; color: var(--od-color-text); }
.occ-piece-bar .occ-seg button { padding: 0 8px; }
.occ-piece-btn { height: 26px; padding: 0 9px; border: 1px solid var(--od-color-border); border-radius: var(--od-radius-sm); background: var(--od-color-surface); color: var(--od-color-text); font: inherit; font-size: 12px; cursor: pointer; }
.occ-piece-btn:hover { background: var(--od-color-hover); }
.occ-piece-btn[aria-pressed="true"] { border-color: var(--od-color-accent); color: var(--od-color-accent); }
.occ-piece-btn:disabled { opacity: 0.4; cursor: default; }
.occ-piece-btn:disabled:hover { background: var(--od-color-surface); }
.occ-piece-label { color: var(--od-color-text-muted); font-size: 12px; }
.occ-piece-bar .occ-nn-select { width: 112px; }
`;
