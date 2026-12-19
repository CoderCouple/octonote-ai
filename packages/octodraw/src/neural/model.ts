import type { Diagnostic } from '../dsl/types';

// Neural network figures: code whose first line is `nn <component>`. One figure
// is one component (a neuron, a layer, a whole network); a lesson is several
// figures on a canvas.

import type { ComputeNode } from './autograd';

export const NEURAL_COMPONENTS = ['network', 'layer', 'neuron', 'batch', 'set', 'compute'] as const;
export type NeuralComponent = (typeof NEURAL_COMPONENTS)[number];

export const ACTIVATIONS = ['linear', 'step', 'sigmoid', 'tanh', 'relu', 'leaky-relu', 'softmax'] as const;
export type Activation = (typeof ACTIVATIONS)[number];

export type NeuralDirection = 'right' | 'down';

/** One column of neurons. */
export interface NeuralLayer {
  name: string;
  role: 'input' | 'hidden' | 'output';
  size: number;
  activation?: Activation;
  /** One per neuron (input features, output classes). */
  labels?: string[];
  /** Palette name or CSS colour; replaces the role's colour. */
  color?: string;
  /** Fraction of neurons dropped (drawn crossed out, their edges removed). */
  dropout?: number;
  /** Known values per neuron (inputs, or computed outputs). */
  values?: number[];
  /** 1-based source line that declared it. */
  line: number;
}

export interface NeuralNetwork {
  component: 'network' | 'layer';
  layers: NeuralLayer[];
  /** Weights per layer after the first, `weights[l][j][i]` = layer l neuron j ← previous neuron i. */
  weights?: (number[][] | undefined)[];
  biases?: (number[] | undefined)[];
}

export interface NeuralNeuron {
  component: 'neuron';
  /** Number of inputs. */
  inputs: number;
  values?: number[];
  weights?: number[];
  bias?: number;
  activation: Activation;
  labels?: string[];
  color?: string;
}

/** One set of inputs: a single sample's feature values (a vector). */
export interface NeuralSet {
  component: 'set';
  /** Number of inputs (features). */
  size: number;
  values?: number[];
  /** Feature names. */
  features?: string[];
  /** What the sample is (its class), written beside it. */
  label?: string;
  color?: string;
}

/** A batch: one or more sets of inputs stacked as rows (X), and with weights X · Wᵀ + b = outputs. */
export interface NeuralBatch {
  component: 'batch';
  /** One row per set; a shape alone when no values were given. */
  inputs: { rows: number; cols: number; values?: number[][] };
  /** Per row: the set's name (its class / label), if given. */
  rowLabels?: (string | undefined)[];
  weights?: number[][];
  biases?: number[];
  activation?: Activation;
  /** Column names (features). */
  features?: string[];
  /** Computed when inputs, weights and biases fit together. */
  outputs?: number[][];
  color?: string;
}

/** A computational graph: named values and the operations between them. */
export interface NeuralCompute {
  component: 'compute';
  nodes: Map<string, ComputeNode>;
  /** `backward y = 1`: gradients of `from`, seeded with `seed`. */
  backward?: { from: string; seed: number };
}

export interface NeuralSettings {
  title?: string;
  direction: NeuralDirection;
  /** A layer with more neurons than this shows the first few, ⋮, then the last ones. */
  max: number;
  /** What to write on the figure: sizes, activations, weights, sum, output(s). */
  show: ReadonlySet<string>;
  /** Neuron `index` (0-based) of the named layer, lit with its incoming edges. */
  highlight?: { layer: string; index: number; line: number };
  pass?: 'forward' | 'backward';
}

export interface NeuralDoc {
  /** Undefined when the first line names no known component. */
  body?: NeuralNetwork | NeuralNeuron | NeuralBatch | NeuralSet | NeuralCompute;
  settings: NeuralSettings;
  diagnostics: Diagnostic[];
}

export const DEFAULT_MAX_NEURONS = 8;
