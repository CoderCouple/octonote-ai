import type { DiagramType } from '../dsl/detect';

// The syntax reference a model needs to write octodraw diagrams. Plain text,
// so hosts can use it anywhere (browser, server, CLI agents).

/** How a reply is shaped when a model's whole job is writing the diagram (DiagramChat). */
const REPLY = `- Reply with exactly one fenced code block (\`\`\`octodraw ... \`\`\`) holding the whole diagram, then at most one short sentence. No other prose.`;

const COMMON = `- One statement per line. Comments start with //.
- Names may contain spaces; quote a name that contains [ ] { } : , > < or a dash surrounded by spaces.
- Properties go in square brackets after a name: [icon: aws-lambda, color: blue]. Quote values containing commas.
- Colors: blue, green, red, orange, purple, yellow, pink, gray (or a hex like #3b82f6).
- Settings on their own line at the top: title <text>, colorMode pastel|bold|outline, styleMode shadow|plain|watercolor, typeface clean|rough|mono.`;

const ARCHITECTURE = `ARCHITECTURE DIAGRAMS AND FLOWCHARTS (the default type)
Settings: direction right|down|left|up.
Node:   Name [icon: <icon>, color: <color>, shape: <shape>, label: <text>, description: <text>, link: <url>]
        shapes: rectangle, cylinder, diamond, document, ellipse, hexagon, oval, parallelogram, star, trapezoid, triangle, circle
Group:  Name [icon: <icon>, color: <color>] {
          child nodes and groups, nested to any depth
        }
Edge:   A > B          arrow      A < B   reverse arrow   A <> B  both ends
        A - B          line       A -- B  dashed line     A --> B dashed arrow
        A > B, C: label [color: green]   (one source to several targets; label after the colon)
        Chains work: A > B > C. Edges may point at groups.
        Declare nodes before or inside groups; an edge to an undeclared name creates a plain node.
Style (optional; leave out for the default look):
        nodes and groups: textSize: small|medium|large|<px>, textAlign: left|center|right, textColor: <color>,
          border: solid|dashed|dotted, strokeWidth: thin|medium|thick, typeface: clean|rough|mono, iconSize: small|medium|large (icon nodes)
        edges (in the brackets after the label): line: solid|dashed|dotted, strokeWidth: thin|medium|thick, labelSize: small|medium|large,
          routing: auto|straight, startArrow: none|arrow|open|dot, endArrow: none|arrow|open|dot
        e.g. Gateway [icon: aws-api-gateway, color: blue, border: dashed]   Web > Gateway: HTTPS [line: dotted, endArrow: open]
Extensions for maps (optional): team: <name>, tech: <name>, tags: "a, b" on nodes; collapsed: true on a group.
Flows (optional walkthroughs over existing nodes):
        flow Place an order {
          User > API: sends the order
          API > DB: stores it
        }
Flowcharts use the same syntax with shapes: oval for start/end, diamond for decisions, parallelogram for input/output; label decision edges "yes"/"no".
Icons: provider-service names such as aws-lambda, aws-api-gateway, aws-simple-storage-service, aws-rds, aws-ec2, aws-sqs, aws-dynamodb,
gcp-cloud-run, gcp-bigquery, gcp-cloud-storage, azure-functions, azure-sql-database, azure-cosmos-db, k8s-pod, k8s-namespace,
tech logos such as postgres, redis, kafka, react, nodejs, python, go, docker, github, stripe, openai,
and general icons such as user, users, server, database, globe, monitor, mobile, lock, key, mail, cloud, cpu, file, settings, credit-card, cart.`;

const ERD = `ENTITY RELATIONSHIP DIAGRAMS
Settings: notation crows-feet|chen.
Entity: users [icon: user, color: blue] {
          id string pk
          email string unique
          teamId string fk
        }
Relationship (entity.attribute on each side): users.teamId > teams.id
        <  one-to-many    >  many-to-one    -  one-to-one    <>  many-to-many
        A trailing ": label" names the relationship.`;

const SEQUENCE = `SEQUENCE DIAGRAMS
Participants are created on first use and can take properties: Client [icon: monitor] > Server: GET /data
Messages: A > B: text (call), A --> B: text (dashed return), A < B, A <> B, A - B.
Activation: activate Server / deactivate Server on their own lines.
Blocks: loop|alt|opt|par|break [label: text] { messages }
        alt [label: cached] { ... }
        else [label: not cached] { ... }     (else follows alt; "and" follows par)
Settings: autoNumber on|nested|off.`;

const BPMN = `BPMN (SWIMLANE) DIAGRAMS
Flow objects: Name [type: activity|event|gateway] (activity is the default). Events with no incoming connection are starts, with no outgoing one ends; gateways are decisions.
Pools and lanes: a top-level group is a pool, groups inside it are its lanes:
        Customer [color: blue] {
          Place order [type: activity]
        }
        Shop {
          Sales {
            Order received [type: event]
            In stock? [type: gateway]
          }
          Warehouse {
            Ship order
          }
        }
Connections as in architecture diagrams: Order received > In stock? > Ship order: yes. Labels on gateway branches (yes/no).
Optional: gateway: exclusive|parallel|inclusive|event on gateways, event: message|timer|error|signal on events; type: subprocess (a task with its own process), type: data (data object), type: store (data store), linked with -- ; attached: <task> puts an event on that task's edge (a boundary event). Connections between pools are drawn as message flows.`;

export const NEURAL = `NEURAL NETWORK FIGURES (for explaining how neural networks compute; the first line is nn <component>, one component per figure)
nn neuron: inputs 1, 2, 3 (or a count: inputs 3) · weights 0.2, 0.8, -0.5 · bias 2 · activation relu · show sum (writes the arithmetic). With numbers it computes the sum and output.
nn layer: inputs 1, 2, 3, 2.5 (or a count) · neurons 3 [activation: relu] · weights, then one indented row of numbers per neuron on the lines below · biases 2, 3, 0.5. With numbers it computes each neuron's output.
nn network: input Name [size: 3, labels: x1 x2 x3], then dense Name [size: 64, activation: relu, labels: …, color: …] per layer (the last is the output); dropout Name [rate: 0.1] crosses out neurons of that layer; max 8 (bigger layers show the first and last neurons around ⋮); optional values: input X [size: 4, values: 1 2 3 2.5], weights Layer name: then one row per input (one number per neuron), biases Layer name: 2, 3, 0.5 (with all of them each layer's outputs are computed); show sizes, weights, biases; highlight Layer name.2 (a neuron and its incoming edges); pass forward|backward; direction right|down.
nn set: one set of inputs (one sample): inputs 1, 2, 3, 2.5 · features x1 x2 x3 x4 · label cat.
nn batch: one or more sets of inputs, one line each (set 1, 2, 3, 2.5 [label: cat]), or sets 32 [inputs: 4] for a shape only; features …; optional weights (rows) + biases + activation, which draws X · Wᵀ + b = outputs with every value computed.
nn compute: a computational graph. Name each value (x0 = 1), then one step per line with one kind of operator (m0 = x0 * w0, z = m0 + m1 + b) or a function (y = relu(z); also max(a, b), exp, log, sigmoid, tanh); backward y = 1 adds the gradients; show local adds local derivatives.
Activations: linear, step, sigmoid, tanh, relu, leaky-relu, softmax. Every figure may start with a title line. Readers can click neurons to see their weights and play the forward (and backward) pass.`;

const TYPE_HINT: Record<DiagramType, string> = {
  flow: 'The diagram is an architecture diagram or flowchart.',
  erd: 'The diagram is an entity relationship diagram. Its first line must be `notation crows-feet` (or chen) so the type is recognised.',
  sequence: 'The diagram is a sequence diagram.',
  bpmn: 'The diagram is a BPMN swimlane diagram: give every flow object a type (activity, event or gateway) so the type is recognised.',
  neural: 'The diagram is a neural network figure: its first line is `nn network`, `nn layer`, `nn neuron`, `nn set` or `nn batch`.',
};

export interface SystemPromptOptions {
  /** Restrict the reference to one diagram type; omit to describe all of them. */
  type?: DiagramType;
  /** Extra instructions from the host (house style, icon pack names, …). */
  instructions?: string;
}

/**
 * The language itself, without how to shape a reply: for hosts whose model
 * writes diagrams as one of several tasks (Octonote's chat assistant).
 */
export function diagramSyntax(type?: DiagramType, replyRule?: string): string {
  const sections = type ? [{ flow: ARCHITECTURE, erd: ERD, sequence: SEQUENCE, bpmn: BPMN, neural: NEURAL }[type]] : [ARCHITECTURE, ERD, SEQUENCE, BPMN, NEURAL];
  return [
    ["Rules for every diagram type:", replyRule, COMMON].filter(Boolean).join("\n"),
    ...sections,
    `When editing, return the complete updated diagram, keep everything the user didn't ask to change (names, icons, colors, order), and keep its diagram type unless asked otherwise.
A new diagram starts with a short \`title\` line naming it.
Prefer clear, well-grouped diagrams: 5–25 nodes, groups for systems, networks or teams, short labels, an icon on every node where one fits.`,
  ].join('\n\n');
}

/** System prompt teaching a model octodraw's diagram-as-code syntax (Eraser compatible). */
export function diagramSystemPrompt(options: SystemPromptOptions = {}): string {
  return [
    'You write diagrams in octodraw, a diagram-as-code language compatible with Eraser. You create new diagrams from a description and edit existing ones on request.',
    diagramSyntax(options.type, REPLY),
    options.type ? TYPE_HINT[options.type] : '',
    options.instructions ?? '',
  ]
    .filter(Boolean)
    .join('\n\n');
}
