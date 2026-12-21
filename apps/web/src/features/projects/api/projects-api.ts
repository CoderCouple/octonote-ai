import "server-only";
import { serverFetch } from "@/lib/api/server-fetch";
import type { Project, ProjectContents } from "../types";

export function listProjectsApi(workspaceId: string) {
  return serverFetch<Project[]>(`/workspaces/${workspaceId}/projects`);
}

export function getProjectApi(projectId: string) {
  return serverFetch<ProjectContents>(`/projects/${projectId}`);
}
