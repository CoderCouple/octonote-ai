import { clientApi } from "@/lib/api/client-fetch";
import type { Project, ProjectCreate, ProjectUpdate } from "../types";

export function createProjectClientApi(workspaceId: string, body: ProjectCreate) {
  return clientApi.post<Project>(`/workspaces/${workspaceId}/projects`, body);
}

export function updateProjectClientApi(projectId: string, body: ProjectUpdate) {
  return clientApi.patch<Project>(`/projects/${projectId}`, body);
}

export function deleteProjectClientApi(projectId: string) {
  return clientApi.delete<void>(`/projects/${projectId}`);
}

export function listProjectsClientApi(workspaceId: string) {
  return clientApi.get<Project[]>(`/workspaces/${workspaceId}/projects`);
}
