import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import { ResourceKindSchema } from "@octonote/shared";
import { BadRequest } from "../../../common/error/error-factory";
import type { ResourceKind } from "../../../model/sharing.model";

/**
 * A `:kind` in a URL, read together with its `:id`. Links and clients from
 * before 2026-12-20 say `project` for a stack and `notebook` for a project
 * (and `split` / `presentation`), so the folder-or-stack words are decided by
 * the id's prefix: prj_ / stk_ = stack, ntb_ = project.
 */
export function resolveResourceKind(kind: string, id: string | undefined): ResourceKind {
  if (kind === "stack" || kind === "project" || kind === "notebook" || kind === "split") {
    if (id?.startsWith("stk_") || id?.startsWith("prj_")) return "stack";
    if (id?.startsWith("ntb_")) return "project";
    if (kind === "notebook") return "project";
    if (kind === "split") return "stack";
    return kind;
  }
  if (kind === "presentation") return "deck";
  const parsed = ResourceKindSchema.safeParse(kind);
  if (!parsed.success) throw BadRequest(`Unknown kind "${kind}".`);
  return parsed.data;
}

/** `@ResourceKindParam() kind: ResourceKind` in place of `@Param("kind")`. */
export const ResourceKindParam = createParamDecorator((_: unknown, ctx: ExecutionContext): ResourceKind => {
  const req = ctx.switchToHttp().getRequest<{ params: Record<string, string | undefined> }>();
  return resolveResourceKind(req.params.kind ?? "", req.params.id);
});
