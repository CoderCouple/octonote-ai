import type { Activation } from './model';

/** The activation applied to a whole layer's sums (softmax needs all of them). */
export function activate(activation: Activation | undefined, z: number[]): number[] {
  switch (activation) {
    case 'step':
      return z.map((v) => (v > 0 ? 1 : 0));
    case 'sigmoid':
      return z.map((v) => 1 / (1 + Math.exp(-v)));
    case 'tanh':
      return z.map((v) => Math.tanh(v));
    case 'relu':
      return z.map((v) => Math.max(0, v));
    case 'leaky-relu':
      return z.map((v) => (v > 0 ? v : 0.01 * v));
    case 'softmax': {
      const top = Math.max(...z);
      const exp = z.map((v) => Math.exp(v - top));
      const sum = exp.reduce((a, b) => a + b, 0);
      return exp.map((v) => v / sum);
    }
    default:
      return z;
  }
}

/** Σ wᵢ·xᵢ + b. */
export function weightedSum(inputs: number[], weights: number[], bias = 0): number {
  let sum = bias;
  for (let i = 0; i < inputs.length; i++) sum += inputs[i]! * (weights[i] ?? 0);
  return sum;
}

/** A dense layer's sums: W·x + b (W has one row per neuron). */
export function layerSums(inputs: number[], weights: number[][], biases: number[] = []): number[] {
  return weights.map((row, j) => weightedSum(inputs, row, biases[j] ?? 0));
}

/** Numbers as the book writes them: at most 3 decimals, no trailing zeros, a real minus sign. */
export function formatNumber(value: number, decimals = 3): string {
  if (!Number.isFinite(value)) return String(value);
  const rounded = Number(value.toFixed(decimals));
  const text = String(Object.is(rounded, -0) ? 0 : rounded);
  return text.replace(/^-/, '−');
}

export const ACTIVATION_LABEL: Record<Activation, string> = {
  linear: 'Linear',
  step: 'Step',
  sigmoid: 'Sigmoid',
  tanh: 'Tanh',
  relu: 'ReLU',
  'leaky-relu': 'Leaky ReLU',
  softmax: 'Softmax',
};
