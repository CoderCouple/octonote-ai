import { accessOf, type Project } from "@octonote/shared";

export { accessOf };

/** Project name + "published via" for an item's projectId. */
export function projectLookup(projects: Project[]) {
  const byId = new Map(projects.map((n) => [n.id, n]));
  return (
    projectId: string | null | undefined,
    item: { publishedAt: string | null },
  ) => {
    const nb = projectId ? byId.get(projectId) : undefined;
    return {
      project: nb ?? null,
      projectName: nb?.name ?? null,
      publishedVia: !item.publishedAt && nb?.publishedAt ? nb.name : null,
    };
  };
}
