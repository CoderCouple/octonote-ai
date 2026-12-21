import "server-only";
import { serverFetch } from "@/lib/api/server-fetch";
import type { Stack, StackWithPair } from "../types";

export function listStacksApi(workspaceId: string) {
  return serverFetch<Stack[]>(`/workspaces/${workspaceId}/stacks`);
}

export function getStackApi(stackId: string) {
  return serverFetch<StackWithPair>(`/stacks/${stackId}`);
}
