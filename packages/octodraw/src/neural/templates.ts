/** Starter code for neural network figures, one per component. */
export const NEURAL_TEMPLATES: { id: string; label: string; hint: string; source: string }[] = [
  {
    id: 'nn-neuron',
    label: 'Neuron',
    hint: 'Inputs × weights, sum, bias, activation',
    source: `nn neuron
title One neuron
inputs 1, 2, 3
weights 0.2, 0.8, -0.5
bias 2
activation relu
show sum
`,
  },
  {
    id: 'nn-layer',
    label: 'Layer',
    hint: 'A layer of neurons and its outputs',
    source: `nn layer
title A layer of neurons
inputs 1, 2, 3, 2.5
weights
  0.2, 0.8, -0.5, 1
  0.5, -0.91, 0.26, -0.5
  -0.26, -0.27, 0.17, 0.87
biases 2, 3, 0.5
`,
  },
  {
    id: 'nn-network',
    label: 'Network',
    hint: 'Layers fully connected',
    source: `nn network
title Neural network
input Inputs [size: 3]
dense Hidden 1 [size: 4, activation: relu]
dense Hidden 2 [size: 4, activation: relu]
dense Output [size: 2, activation: softmax]
`,
  },
  {
    id: 'nn-set',
    label: 'Set of inputs',
    hint: 'One sample: its feature values',
    source: `nn set
title One set of inputs
inputs 1, 2, 3, 2.5
features x1 x2 x3 x4
`,
  },
  {
    id: 'nn-batch',
    label: 'Batch',
    hint: 'Sets of inputs through a layer at once',
    source: `nn batch
title A batch of inputs
set 1, 2, 3, 2.5
set 2, 5, -1, 2
set -1.5, 2.7, 3.3, -0.8
weights
  0.2, 0.8, -0.5, 1
  0.5, -0.91, 0.26, -0.5
  -0.26, -0.27, 0.17, 0.87
biases 2, 3, 0.5
`,
  },
  {
    id: 'nn-dropout',
    label: 'Dropout',
    hint: 'Neurons switched off at random while training',
    source: `nn network
title Dropout
input Inputs [size: 4]
dense Hidden [size: 8, activation: relu]
dropout Hidden [rate: 0.5]
dense Output [size: 3, activation: softmax]
`,
  },
  {
    id: 'nn-compute',
    label: 'Computational graph',
    hint: 'Values forward, gradients back',
    source: `nn compute
title Backprop through one neuron
x0 = 1
w0 = -3
x1 = -2
w1 = -1
x2 = 3
w2 = 2
b = 1
m0 = x0 * w0
m1 = x1 * w1
m2 = x2 * w2
z = m0 + m1 + m2 + b
y = relu(z)
backward y = 1
`,
  },
];
