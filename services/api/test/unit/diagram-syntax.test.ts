import { diagramSyntax, NEURAL } from "@octonote/octodraw/prompt";
import { describe, expect, it } from "vitest";
import { DIAGRAM_SYNTAX } from "../../src/service/lib/diagram-syntax";

describe("the chat assistant's diagram syntax", () => {
  it("is octodraw's own reference (regenerate src/service/lib/diagram-syntax.ts if this fails)", () => {
    expect(DIAGRAM_SYNTAX).toBe([diagramSyntax("flow"), NEURAL].join("\n\n"));
  });
});
