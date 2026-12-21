import { HttpStatus, Injectable, Optional } from "@nestjs/common";
import { AiKeysService } from "./ai-keys.service";
import { AppError } from "../common/error/app-error";
import { ErrorCode } from "../common/error/error-codes";

/**
 * Interactive note blocks (widgets, flashcards, quizzes, mind maps, matching,
 * animated scenes, sandboxed apps) and the AI that writes them.
 *
 * @octonote/compose is an ES module; TypeScript turns this import() into
 * require(), which Node 22.12+ can do for ES modules (require(esm)).
 */
type Compose = typeof import("@octonote/compose");
let composeModule: Promise<Compose> | null = null;
function loadCompose(): Promise<Compose> {
  composeModule ??= import("@octonote/compose");
  return composeModule;
}

/** AI calls per person per hour; the model is the expensive part. */
const MAX_AI_PER_HOUR = 30;
const HOUR = 3_600_000;

type Block = { type?: unknown; id?: unknown; props?: Record<string, unknown>; content?: unknown; children?: unknown };

export interface InteractiveProblem {
  blockId: string;
  kind: string;
  issues: { path: string; message: string }[];
}

/** What Studio asks for, by kind, where "one <kind> block" isn't enough. */
const STUDIO_WHAT: Record<string, string> = {
  text: "a clear summary in markdown: a one-line gist, then the main points as a short list, then why it matters",
  widget: "one widget block: a single focused explorable of the source's key relationship",
};

/**
 * Studio's instructions for kinds that need more than "cover the main ideas".
 * A widget is the same JSON a note's ```widget fence holds, checked by the
 * same validator; this steers it to one explorable (sliders, a formula line
 * and a live chart) built around the relationship the source turns on.
 */
const STUDIO_BRIEF: Record<string, string> = {
  widget: [
    "You are working in Octonote Studio: turn the source the person gives you into ONE widget block, a small explorable that lets the reader feel the source's key relationship by changing it.",
    "",
    "First decide, silently, which single relationship between quantities the source most depends on: a rate, a proportion, a growth or decay, a trade-off, a threshold, a formula it states or clearly relies on. Pick the one whose behaviour is most worth seeing, not the first number mentioned. Build the whole widget around it; don't try to cover everything.",
    "",
    "Build it like this:",
    "- inputs: 1 to 3 sliders for the quantities the reader should vary, each with a clear label, a realistic min, max and step taken from the source's own figures or ranges, a sensible starting value (use the source's example values when it gives them), and a unit via format.",
    "- values: name the intermediate and result quantities with formulas over the inputs, in order, so the maths is written once and reused.",
    "- views, in this order: a formula view that writes the relationship out with live numbers (tex: true when the notation needs it, with live values in double braces); a stats view with the one or two results that matter, each with a short note on what it means; a chart view that plots the result against one input (x from the slider's min to max, series y as a formula in x using the other inputs) with a mark at the current value, so moving a slider moves the curve and the marker.",
    "- title: short and specific to the source (what is being explored, not \"Interactive widget\"). description: one sentence inviting the reader to try something specific and say what to notice. note: the assumptions or simplifications, briefly.",
    "",
    "Stay faithful to the source: use its quantities, names, units and figures, in its language. If the source states the relationship, use exactly that. If it only describes it in words, use the standard formula that expresses what it says and name the assumption in note; never invent data, results or claims the source doesn't support. If the source has no quantities at all, model the simplest honest relationship behind its main idea (for example a proportion or rate it implies) and say in note that it's illustrative.",
    "Keep every formula valid for the whole slider range (no division by zero, no negative bases with fractional powers) and keep the chart readable: a y range that fits the values, axis labels with units.",
  ].join("\n"),
};

@Injectable()
export class ComposeAiService {
  private readonly recent = new Map<string, number[]>();

  /** Without the keys service (some tests), everyone uses the server's key. */
  constructor(@Optional() private readonly keys?: AiKeysService) {}

  /**
   * The API key for this person's AI calls: their own when they've added one
   * (bring your own key), else the server's. `own` says which.
   */
  private async keyFor(userId: string): Promise<{ apiKey: string; own: boolean }> {
    const own = (await this.keys?.keyFor(userId)) ?? null;
    if (own) return { apiKey: own, own: true };
    const server = process.env.ANTHROPIC_API_KEY?.trim();
    if (!server) throw new AppError(ErrorCode.SERVER_ERROR, "AI isn't set up on this server. You can add your own Anthropic key in Settings → AI.", HttpStatus.SERVICE_UNAVAILABLE);
    return { apiKey: server, own: false };
  }

  /** Notes may embed every catalog kind, including sandboxed custom apps (user decision 2026-11-11). */
  private async catalog() {
    const compose = await loadCompose();
    return { compose, catalog: compose.defaultCatalog.with(compose.customEntry) };
  }

  protected async model(userId: string) {
    const { apiKey } = await this.keyFor(userId);
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const compose = await loadCompose();
    return compose.anthropicModel(new Anthropic({ apiKey }), process.env.COMPOSE_MODEL?.trim() || "claude-opus-5-5");
  }

  /**
   * Counts one AI call against the person's hourly allowance (shared by every
   * AI feature), or refuses. People using their own key pay for their calls,
   * so they have no allowance.
   */
  async useAiCall(userId: string) {
    if ((await this.keys?.keyFor(userId)) ?? null) return;
    this.limit(userId);
  }

  /** Throws the "AI isn't set up" error now, before work that would only fail later. */
  async assertReady(userId: string) {
    await this.keyFor(userId);
  }

  /** The Anthropic client and model for this person, for features that talk to Claude directly (the in-app chat). */
  async anthropic(userId: string) {
    const { apiKey } = await this.keyFor(userId);
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    return { client: new Anthropic({ apiKey }), model: process.env.CHAT_MODEL?.trim() || process.env.COMPOSE_MODEL?.trim() || "claude-opus-5-5" };
  }

  /** Checks one block's spec; issues read like instructions, for a model to fix. */
  async checkSpec(kind: string, spec: unknown): Promise<{ ok: true } | { ok: false; issues: { path: string; message: string }[] }> {
    if (!spec || typeof spec !== "object" || Array.isArray(spec)) return { ok: false, issues: [{ path: "spec", message: "Must be a JSON object" }] };
    const { compose, catalog } = await this.catalog();
    if (!catalog.get(kind)) return { ok: false, issues: [{ path: "kind", message: `Unknown kind "${kind}"` }] };
    const result = compose.checkBlock(catalog, { ...(spec as object), kind }, "b1");
    return result.ok ? { ok: true } : { ok: false, issues: result.issues.slice(0, 12) };
  }

  /** In-memory, per API instance: enough to stop runaway loops and abuse while we run one instance. */
  private limit(userId: string) {
    const now = Date.now();
    const calls = (this.recent.get(userId) ?? []).filter((t) => now - t < HOUR);
    if (calls.length >= MAX_AI_PER_HOUR) {
      throw new AppError(ErrorCode.RATE_LIMITED, "That's a lot of AI requests in one hour. Please try again a little later.", HttpStatus.TOO_MANY_REQUESTS);
    }
    calls.push(now);
    this.recent.set(userId, calls);
  }

  /** Writes a note section for a request: text plus whatever interactive blocks fit, as markdown. */
  async compose(userId: string, request: string): Promise<{ markdown: string; strategy: string; kinds: string[] }> {
    await this.useAiCall(userId);
    const [{ compose, catalog }, model] = await Promise.all([this.catalog(), this.model(userId)]);
    try {
      const { response, plan } = await compose.compose({ question: request, model, catalog, allowCustom: true });
      return { markdown: compose.responseToMarkdown(response), strategy: plan.strategy, kinds: response.blocks.map((b) => b.kind) };
    } catch (error) {
      throw new AppError(ErrorCode.SERVER_ERROR, `The AI couldn't build this: ${(error as Error).message}`, HttpStatus.BAD_GATEWAY);
    }
  }

  /**
   * Makes exactly one block of `kind` from a source (Studio): the model sees
   * only that kind's guidance and JSON Schema, the result is validated, and a
   * block that fails gets one repair round. Returns the block's JSON without
   * `kind`, and a title for it.
   */
  async generate(userId: string, input: { kind: string; title: string; source: string }, opts: { counted?: boolean } = {}): Promise<{ spec: Record<string, unknown>; title: string }> {
    if (!opts.counted) await this.useAiCall(userId);
    const [{ compose, catalog }, model] = await Promise.all([this.catalog(), this.model(userId)]);
    const focused = catalog.only([input.kind]);
    if (!focused.get(input.kind)) throw new AppError(ErrorCode.INVALID_REQUEST, `Unknown kind "${input.kind}"`, HttpStatus.BAD_REQUEST);
    const what = STUDIO_WHAT[input.kind] ?? `one ${input.kind} block`;
    let raw: Record<string, unknown>;
    try {
      raw = (await model.callTool({
        system: `${compose.composerSystem(focused)}\n\n${STUDIO_BRIEF[input.kind] ?? `You are working in Octonote Studio: turn the source the person gives you into ${what}. Use only what the source says; don't add outside facts. Cover its most important ideas, in the source's language. Give the block a short, specific title.`}`,
        messages: [
          {
            role: "user",
            content: `Make ${what} from this source.\n\n<source title=${JSON.stringify(input.title)}>\n${input.source}\n</source>`,
          },
        ],
        tool: { ...compose.repairTool(focused, input.kind), name: "make_block", description: `Return the ${input.kind} block.` },
        maxTokens: 16000,
      })) as Record<string, unknown>;
    } catch (error) {
      throw new AppError(ErrorCode.SERVER_ERROR, `The AI couldn't make this: ${(error as Error).message}`, HttpStatus.BAD_GATEWAY);
    }
    let result = compose.checkBlock(focused, { ...raw, kind: input.kind }, "b1");
    if (!result.ok) {
      // One repair round: the model sees its block and the exact problems. The kind is
      // put back on whatever it returns, so a reply without it isn't refused for that.
      try {
        const fixed = (await model.callTool({
          system: compose.composerSystem(focused),
          messages: [
            {
              role: "user",
              content: `This ${input.kind} block failed validation. Fix every problem and keep its content otherwise.\n\nBlock:\n${JSON.stringify(raw)}\n\nProblems:\n${result.issues.map((i) => `- ${i.path || "(block)"}: ${i.message}`).join("\n")}`,
            },
          ],
          tool: compose.repairTool(focused, input.kind),
          maxTokens: 16000,
        })) as Record<string, unknown>;
        result = compose.checkBlock(focused, { ...fixed, kind: input.kind }, "b1");
      } catch {
        // Keep the first problems; they explain the failure best.
      }
    }
    if (!result.ok) {
      const first = result.issues[0];
      throw new AppError(ErrorCode.SERVER_ERROR, `The AI's ${input.kind} didn't check out${first ? ` (${first.path ? `${first.path}: ` : ""}${first.message})` : ""}. Try again.`, HttpStatus.BAD_GATEWAY);
    }
    const { kind: _kind, ...spec } = (result.block.source ?? {}) as Record<string, unknown>;
    const title = typeof spec.title === "string" && spec.title.trim() ? spec.title.trim() : input.title;
    return { spec, title };
  }

  /**
   * "Let AI design it": plans a deck's slides from a brief (the
   * source's text and numbered refs to its blocks). Returns the plan only;
   * the deck is built from it by @octonote/slides, reusing the source's
   * blocks as they are.
   */
  async designSlides(userId: string, brief: { title: string; text: string }, schema: Record<string, unknown>, system: string): Promise<unknown> {
    await this.useAiCall(userId);
    const model = await this.model(userId);
    try {
      return await model.callTool({
        system,
        messages: [{ role: "user", content: `Design the slides for this source.\n\n<source title=${JSON.stringify(brief.title)}>\n${brief.text}\n</source>` }],
        tool: { name: "design_slides", description: "Return the deck's slides, in order.", inputSchema: schema },
        maxTokens: 16000,
      });
    } catch (error) {
      throw new AppError(ErrorCode.SERVER_ERROR, `The AI couldn't design these slides: ${(error as Error).message}`, HttpStatus.BAD_GATEWAY);
    }
  }

  /** Changes one interactive block as asked ("make it harder", "add two cards"). */
  async editBlock(userId: string, input: { kind: string; spec: Record<string, unknown>; instruction: string }): Promise<{ kind: string; spec: Record<string, unknown> }> {
    await this.useAiCall(userId);
    const [{ compose, catalog }, model] = await Promise.all([this.catalog(), this.model(userId)]);
    const current = compose.restoreResponse(catalog, { blocks: [{ id: "b1", ...input.spec, kind: input.kind }] });
    if (!current) throw new AppError(ErrorCode.VALIDATION_ERROR, "Fix this block's errors before asking the AI to change it.", HttpStatus.UNPROCESSABLE_ENTITY);
    let result: { kind: string; spec: Record<string, unknown> } | null = null;
    for await (const event of compose.editResponse({ response: current, instruction: input.instruction, model, catalog })) {
      if (event.type === "error") throw new AppError(ErrorCode.SERVER_ERROR, `The AI couldn't change this: ${event.message}`, HttpStatus.BAD_GATEWAY);
      if (event.type === "done") {
        const block = event.response.blocks[0];
        if (block?.source) {
          const { kind, ...spec } = block.source as Record<string, unknown>;
          result = { kind: String(kind), spec };
        }
      }
    }
    if (!result) throw new AppError(ErrorCode.SERVER_ERROR, "The AI didn't return a usable block.", HttpStatus.BAD_GATEWAY);
    return result;
  }

  /** What an agent needs to write one kind of interactive block: guidance, an example and the JSON Schema. */
  async format(kind?: string) {
    const { catalog } = await this.catalog();
    const kinds = ["widget", "infographic", "flashcards", "mcq", "quiz", "mindmap", "matching", "scene", "custom"];
    if (!kind) {
      return {
        how: "Put a fence named after the kind in the note's markdown, holding the block's JSON (without a kind field), e.g. ```quiz\n{\"questions\":[…]}\n```. Invalid blocks are refused with the reason; fix and retry.",
        kinds: kinds.map((k) => ({ kind: k, summary: catalog.get(k)!.summary, useWhen: catalog.get(k)!.useWhen })),
      };
    }
    const entry = kinds.includes(kind) ? catalog.get(kind) : undefined;
    if (!entry) throw new AppError(ErrorCode.INVALID_REQUEST, `Unknown kind "${kind}". Use one of: ${kinds.join(", ")}`, HttpStatus.BAD_REQUEST);
    const { kind: _kind, ...example } = entry.example;
    return {
      kind,
      fence: `\`\`\`${kind}\n${JSON.stringify(example)}\n\`\`\``,
      summary: entry.summary,
      useWhen: entry.useWhen,
      avoidWhen: entry.avoidWhen,
      jsonSchema: entry.jsonSchema(),
    };
  }

  /** Every interactive block in a note that doesn't validate. */
  async findProblems(document: unknown): Promise<InteractiveProblem[]> {
    const blocks = interactiveBlocks(document);
    if (!blocks.length) return [];
    const { compose, catalog } = await this.catalog();
    const problems: InteractiveProblem[] = [];
    for (const block of blocks) {
      const kind = String(block.props?.kind ?? "");
      const blockId = String(block.id ?? "");
      let spec: unknown;
      try {
        spec = JSON.parse(String(block.props?.spec ?? ""));
      } catch {
        problems.push({ blockId, kind, issues: [{ path: "spec", message: "Not valid JSON" }] });
        continue;
      }
      if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
        problems.push({ blockId, kind, issues: [{ path: "spec", message: "Must be a JSON object" }] });
        continue;
      }
      const result = compose.checkBlock(catalog, { ...(spec as object), kind }, "b1");
      if (!result.ok) problems.push({ blockId, kind, issues: result.issues.slice(0, 5) });
    }
    return problems;
  }

  /** For writes from the CLI and assistants: refuse invalid blocks with a message an agent can act on. */
  async assertValid(document: unknown): Promise<void> {
    const problems = await this.findProblems(document);
    if (!problems.length) return;
    const detail = problems
      .slice(0, 3)
      .map((p) => `${p.kind} block: ${p.issues.map((i) => `${i.path || "(block)"} ${i.message}`).join("; ")}`)
      .join(" | ");
    throw new AppError(ErrorCode.VALIDATION_ERROR, `Invalid interactive block. ${detail}`, HttpStatus.UNPROCESSABLE_ENTITY);
  }

  /**
   * For autosaves from the editor: never block saving. An invalid interactive
   * block becomes a code block holding its JSON, so nothing is lost and it
   * reads back as interactive once fixed.
   */
  async demoteInvalid(document: unknown): Promise<unknown> {
    const problems = await this.findProblems(document);
    if (!problems.length) return document;
    const bad = new Set(problems.map((p) => p.blockId));
    const visit = (blocks: Block[]): Block[] =>
      blocks.map((b) => {
        const children = Array.isArray(b.children) ? visit(b.children as Block[]) : b.children;
        if (b.type !== "interactive" || !bad.has(String(b.id ?? ""))) return { ...b, children };
        return {
          id: b.id,
          type: "codeBlock",
          props: { language: String(b.props?.kind ?? "json") },
          content: [{ type: "text", text: String(b.props?.spec ?? ""), styles: {} }],
          children,
        };
      });
    const doc = document as { blocks?: Block[] };
    return { ...doc, blocks: visit(doc.blocks ?? []) };
  }
}

export function interactiveBlocks(document: unknown): Block[] {
  const found: Block[] = [];
  const visit = (blocks: unknown) => {
    if (!Array.isArray(blocks)) return;
    for (const b of blocks as Block[]) {
      if (b && typeof b === "object") {
        if (b.type === "interactive") found.push(b);
        visit(b.children);
      }
    }
  };
  visit((document as { blocks?: unknown } | null)?.blocks);
  return found;
}
