import { useEffect, useMemo, useState } from 'react';
import type { NeuralEdit } from '../neural/edit';
import { ACTIVATION_LABEL } from '../neural/math';
import { ACTIVATIONS, type Activation } from '../neural/model';
import { parseNeural } from '../neural/parse';

// The selection bar's Neural menu: sizes and activations of a neural figure,
// each change a rewrite of its code (`applyNeuralEdit`), so the code stays the truth.

const MAX = 100_000;

/** − n + with the number editable. */
export function Stepper({ label, value, min = 1, onChange }: { label: string; value: number; min?: number; onChange: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Math.round(Number(draft));
    if (Number.isFinite(n) && n >= min && n <= MAX && n !== value) onChange(n);
    else setDraft(String(value));
  };
  return (
    <div className="occ-stepper occ-nn-stepper">
      <button type="button" aria-label={`Fewer ${label}`} title="Fewer" disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <input
        className="occ-nn-count"
        inputMode="numeric"
        aria-label={label}
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setDraft(String(value));
        }}
      />
      <button type="button" aria-label={`More ${label}`} title="More" disabled={value >= MAX} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}

export function ActivationPicker({ value, onChange, label }: { value: Activation | undefined; onChange: (a: Activation | undefined) => void; label: string }) {
  return (
    <select className="occ-nn-select" aria-label={label} value={value ?? ''} onChange={(e) => onChange((e.target.value || undefined) as Activation | undefined)}>
      <option value="">No activation</option>
      {ACTIVATIONS.filter((a) => a !== 'linear').map((a) => (
        <option key={a} value={a}>
          {ACTIVATION_LABEL[a]}
        </option>
      ))}
    </select>
  );
}

/** What the menu button says for this figure. */
export function neuralMenuLabel(source: string): string {
  const component = parseNeural(source).body?.component;
  return component === 'network' ? 'Layers' : component === 'compute' ? 'Graph' : component ? 'Sizes' : 'Neural';
}

export function NeuralControls({ source, onEdit }: { source: string; onEdit: (edit: NeuralEdit) => void }) {
  const body = useMemo(() => parseNeural(source).body, [source]);
  if (!body) return <p className="occ-nn-note">Name the component on the first line: nn network, nn layer…</p>;

  if (body.component === 'network') {
    const removable = body.layers.length > 2;
    return (
      <div className="occ-nn">
        <div className="occ-pop-label">Layers</div>
        {body.layers.map((layer) => (
          <div key={`${layer.name}:${layer.line}`} className="occ-nn-layer">
            <span className="occ-nn-name" title={layer.name}>
              {layer.name}
            </span>
            <Stepper label={`neurons in ${layer.name}`} value={layer.size} onChange={(size) => onEdit({ kind: 'layer-size', layer: layer.name, size })} />
            {layer.role === 'input' ? <span className="occ-nn-select occ-nn-input">Inputs</span> : <ActivationPicker label={`Activation of ${layer.name}`} value={layer.activation} onChange={(activation) => onEdit({ kind: 'layer-activation', layer: layer.name, activation })} />}
            <button type="button" className="occ-nn-remove" aria-label={`Remove ${layer.name}`} title="Remove this layer" disabled={!removable || layer.role === 'input'} onClick={() => onEdit({ kind: 'remove-layer', layer: layer.name })}>
              ×
            </button>
          </div>
        ))}
        <button type="button" className="occ-nn-add" onClick={() => onEdit({ kind: 'add-layer' })}>
          + Add a hidden layer
        </button>
      </div>
    );
  }

  if (body.component === 'compute') return <p className="occ-nn-note">Edit the graph in its code: one step per line, e.g. m0 = x0 * w0.</p>;

  const rows: { label: string; control: React.ReactNode }[] = [];
  if (body.component === 'neuron') {
    rows.push({ label: 'Inputs', control: <Stepper label="inputs" value={body.inputs} onChange={(count) => onEdit({ kind: 'inputs', count })} /> });
    rows.push({ label: 'Activation', control: <ActivationPicker label="Activation" value={body.activation === 'linear' ? undefined : body.activation} onChange={(activation) => onEdit({ kind: 'activation', activation })} /> });
  } else if (body.component === 'layer') {
    const out = body.layers[1]!;
    rows.push({ label: 'Inputs', control: <Stepper label="inputs" value={body.layers[0]!.size} onChange={(count) => onEdit({ kind: 'inputs', count })} /> });
    rows.push({ label: 'Neurons', control: <Stepper label="neurons" value={out.size} onChange={(count) => onEdit({ kind: 'neurons', count })} /> });
    rows.push({ label: 'Activation', control: <ActivationPicker label="Activation" value={out.activation} onChange={(activation) => onEdit({ kind: 'activation', activation })} /> });
  } else if (body.component === 'set') {
    rows.push({ label: 'Inputs', control: <Stepper label="inputs" value={body.size} onChange={(count) => onEdit({ kind: 'inputs', count })} /> });
  } else if (body.component === 'batch') {
    rows.push({ label: 'Sets', control: <Stepper label="sets" value={body.inputs.rows} onChange={(count) => onEdit({ kind: 'sets', count })} /> });
    rows.push({ label: 'Inputs', control: <Stepper label="inputs per set" value={body.inputs.cols} onChange={(count) => onEdit({ kind: 'inputs', count })} /> });
    if (body.weights) {
      rows.push({ label: 'Neurons', control: <Stepper label="neurons" value={body.weights.length} onChange={(count) => onEdit({ kind: 'neurons', count })} /> });
      rows.push({ label: 'Activation', control: <ActivationPicker label="Activation" value={body.activation === 'linear' ? undefined : body.activation} onChange={(activation) => onEdit({ kind: 'activation', activation })} /> });
    }
  }
  return (
    <div className="occ-nn">
      {rows.map((row) => (
        <div key={row.label} className="occ-nn-row">
          <span className="occ-nn-name">{row.label}</span>
          {row.control}
        </div>
      ))}
      {(body.component === 'layer' || body.component === 'batch' || body.component === 'neuron') && <p className="occ-nn-note">New inputs and neurons start with weights of 0; change them in the code.</p>}
    </div>
  );
}

export const NEURAL_CONTROLS_CSS = `
.occ-nn { display: flex; flex-direction: column; gap: 6px; min-width: 300px; }
.occ-nn-layer { display: grid; grid-template-columns: minmax(64px, 1fr) auto 112px 24px; align-items: center; gap: 6px; }
.occ-nn-row { display: grid; grid-template-columns: 80px 1fr; align-items: center; gap: 8px; }
.occ-nn-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; color: var(--od-color-text); }
.occ-nn-stepper { gap: 3px; }
.occ-nn-stepper button:disabled { opacity: 0.4; cursor: default; }
.occ-nn-count { width: 48px; height: 26px; box-sizing: border-box; padding: 0 4px; border: 1px solid var(--od-color-border); border-radius: var(--od-radius-sm); background: var(--od-color-surface); color: var(--od-color-text); font: inherit; font-size: 12.5px; font-weight: 600; text-align: center; font-variant-numeric: tabular-nums; outline: none; }
.occ-nn-count:focus { border-color: var(--od-color-accent); }
.occ-nn-select { height: 26px; min-width: 0; box-sizing: border-box; padding: 0 4px; border: 1px solid var(--od-color-border); border-radius: var(--od-radius-sm); background: var(--od-color-surface); color: var(--od-color-text); font: inherit; font-size: 12px; }
.occ-nn-input { display: flex; align-items: center; border-color: transparent; background: none; color: var(--od-color-text-muted); }
.occ-nn-remove { width: 24px; height: 24px; border: 0; border-radius: var(--od-radius-sm); background: none; color: var(--od-color-text-muted); font-size: 16px; cursor: pointer; }
.occ-nn-remove:hover:not(:disabled) { background: var(--od-color-hover); color: var(--od-color-text); }
.occ-nn-remove:disabled { visibility: hidden; }
.occ-nn-add { align-self: flex-start; margin-top: 2px; padding: 4px 8px; border: 0; border-radius: var(--od-radius-sm); background: none; color: var(--od-color-accent); font: inherit; font-size: 12.5px; font-weight: 500; cursor: pointer; }
.occ-nn-add:hover { background: var(--od-color-hover); }
.occ-nn-note { margin: 2px 0 0; max-width: 300px; font-size: 11.5px; line-height: 1.4; color: var(--od-color-text-muted); }
`;
