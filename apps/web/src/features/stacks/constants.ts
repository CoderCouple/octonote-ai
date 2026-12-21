export const stackKeys = {
  all: ["stacks"] as const,
  list: (workspaceId: string) => [...stackKeys.all, "list", workspaceId] as const,
};
