/**
 * Canvases from mermaid flowcharts and class diagrams — how the CLI and agents
 * "draw" — or from octodraw diagram code, which becomes one figure (what
 * Insert → Diagram as Code makes: icons, groups, colours). The mermaid
 * parsing and layout live in @octonote/content; this service adds
 * permissions and storage by going through CanvasesService, so every rule
 * (edit access, plan limits, audit) still applies.
 */
import { Injectable } from "@nestjs/common";
import { generateId } from "@octonote/shared";
import { MermaidParseError, mermaidToOctodraw } from "@octonote/content/server";
import type { CanvasCreate } from "../api/v1/request/canvas.request";
import { BadRequest } from "../common/error/error-factory";
import type { Canvas } from "../model/canvas.model";
import { CanvasesService } from "./canvases.service";

@Injectable()
export class CanvasDiagramService {
  constructor(private readonly canvases: CanvasesService) {}

  /** A new canvas, optionally drawn from a flowchart or class diagram. */
  async create(workspaceId: string, input: CanvasCreate, actorUserId: string): Promise<Canvas> {
    const { mermaid, diagram, ...rest } = input;
    if (diagram) return this.createFromDiagram(workspaceId, rest, diagram, actorUserId);
    // Parse before creating, so bad input doesn't leave an empty canvas behind.
    const document = mermaid ? draw(mermaid) : null;
    const canvas = await this.canvases.create(workspaceId, rest, actorUserId);
    return document ? this.canvases.update(canvas.id, { document }, actorUserId) : canvas;
  }

  /** A new canvas holding one figure drawn from octodraw diagram code. */
  async createFromDiagram(workspaceId: string, input: Omit<CanvasCreate, "mermaid" | "diagram">, source: string, actorUserId: string): Promise<Canvas> {
    const document = figure(source);
    const canvas = await this.canvases.create(workspaceId, input, actorUserId);
    return this.canvases.update(canvas.id, { document }, actorUserId);
  }

  /** Redraw an existing canvas as one figure from octodraw diagram code (replaces what's on it). */
  async replaceWithDiagram(canvasId: string, source: string, title: string | undefined, actorUserId: string) {
    return this.canvases.update(canvasId, { document: figure(source), ...(title ? { title } : {}) }, actorUserId);
  }

  /** Redraw an existing canvas from a diagram (replaces what's on it). */
  async replace(canvasId: string, mermaid: string, title: string | undefined, actorUserId: string) {
    return this.canvases.update(
      canvasId,
      { document: draw(mermaid), ...(title ? { title } : {}) },
      actorUserId,
    );
  }
}

function draw(mermaid: string) {
  try {
    return mermaidToOctodraw(mermaid);
  } catch (err) {
    if (err instanceof MermaidParseError) {
      throw BadRequest(err.message, { code: "MERMAID_INVALID", line: err.line ?? null });
    }
    throw err;
  }
}

/** The largest diagram code accepted (the editor's figures are far smaller). */
const MAX_DIAGRAM = 20_000;

/** A canvas document with one auto-sized figure; the canvas lays it out when it draws it. */
function figure(source: string) {
  const code = source.replace(/^```[a-z]*\n?|```\s*$/g, "").trim();
  if (!code) throw BadRequest("The diagram is empty.", { code: "DIAGRAM_INVALID" });
  if (code.length > MAX_DIAGRAM) throw BadRequest("The diagram is too long.", { code: "DIAGRAM_INVALID" });
  return {
    version: 1,
    items: [{ id: generateId("fig").replace(/^fig_/, "").slice(0, 14), type: "figure", source: code, x: 0, y: 0, w: 960, h: 640, autoSize: true }],
  };
}
