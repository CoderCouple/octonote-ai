import type { Activation } from '../neural/model';
import type { NeuralItem } from './model';
import { randomParams } from '../neural/pieces';
import { ActivationPicker, Stepper } from './NeuralControls';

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
          <button type="button" className="occ-piece-btn" aria-pressed={item.params !== false} title={item.role === 'input' ? 'Show the input vector x under the layer' : 'Show the weight matrix W and bias vector b under the layer'} onClick={() => onPatch({ params: item.params === false ? undefined : false })}>
            {item.role === 'input' ? 'x' : 'W & b'}
          </button>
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
          <ActivationPicker label="Activation" value={activation} onChange={(a) => onPatch({ activation: a })} />
        </>
      )}
      {item.piece === 'matrix' && (
        <>
          <span className="occ-piece-label">Shape</span>
          <Stepper label="rows (sets)" value={item.size} onChange={(size) => onPatch({ size })} />
          <span className="occ-piece-label">×</span>
          <Stepper label="columns (inputs)" value={item.cols ?? 1} onChange={(cols) => onPatch({ cols })} />
        </>
      )}
      {item.piece === 'vector' && (
        <>
          <span className="occ-piece-label">Length</span>
          <Stepper label="values" value={item.size} onChange={(size) => onPatch({ size })} />
        </>
      )}
    </div>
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
.occ-pick-bar button { height: 26px; padding: 0 9px; border: 1px solid var(--od-color-border); border-radius: var(--od-radius-sm); background: var(--od-color-surface); color: var(--od-color-text); font: inherit; font-size: 12px; cursor: pointer; }
.occ-pick-bar button:hover:not(:disabled) { background: var(--od-color-hover); }
.occ-pick-bar button[aria-pressed="true"] { border-color: var(--od-color-accent); color: var(--od-color-accent); }
.occ-pick-bar button:disabled { opacity: 0.4; cursor: default; }
.occ-piece-bar { position: absolute; z-index: 4; display: flex; align-items: center; gap: 6px; padding: 5px 6px; background: var(--od-color-raised); border: 1px solid var(--od-color-border); border-radius: var(--od-radius-lg); box-shadow: var(--od-shadow-chrome); white-space: nowrap; font-size: 12.5px; color: var(--od-color-text); }
.occ-piece-bar .occ-seg button { padding: 0 8px; }
.occ-piece-btn { height: 26px; padding: 0 9px; border: 1px solid var(--od-color-border); border-radius: var(--od-radius-sm); background: var(--od-color-surface); color: var(--od-color-text); font: inherit; font-size: 12px; cursor: pointer; }
.occ-piece-btn:hover { background: var(--od-color-hover); }
.occ-piece-btn[aria-pressed="true"] { border-color: var(--od-color-accent); color: var(--od-color-accent); }
.occ-piece-label { color: var(--od-color-text-muted); font-size: 12px; }
.occ-piece-bar .occ-nn-select { width: 112px; }
`;
