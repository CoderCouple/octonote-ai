export const folderKeys = {
  all: ["folders"] as const,
  project: (projectId: string) => [...folderKeys.all, "project", projectId] as const,
  workspace: (workspaceId: string) => [...folderKeys.all, "workspace", workspaceId] as const,
};
