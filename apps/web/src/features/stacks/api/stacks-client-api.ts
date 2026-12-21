import { clientApi } from "@/lib/api/client-fetch";
import { placement } from "@/lib/api/placement";
import type { Stack, StackCreate, StackUpdate, StackWithPair } from "../types";

export function createStackClientApi(workspaceId: string, body: StackCreate) {
  return clientApi.post<StackWithPair>(`/workspaces/${workspaceId}/stacks`, body);
}

export function updateStackClientApi(stackId: string, body: StackUpdate) {
  return clientApi.patch<Stack>(`/stacks/${stackId}`, body);
}

export function archiveStackClientApi(stackId: string) {
  return clientApi.delete<Stack>(`/stacks/${stackId}`);
}

export function moveStackClientApi(stackId: string, projectId: string | null, folderId?: string | null) {
  return clientApi.post<Stack>(`/stacks/${stackId}/move`, placement(projectId, folderId));
}

export function listStacksClientApi(workspaceId: string) {
  return clientApi.get<Stack[]>(`/workspaces/${workspaceId}/stacks`);
}
