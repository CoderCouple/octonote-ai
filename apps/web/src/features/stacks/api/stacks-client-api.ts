import { clientApi } from "@/lib/api/client-fetch";
import { placement } from "@/lib/api/placement";
import { getCanvasClientApi } from "@/features/canvas/api/canvases-client-api";
import { getNoteClientApi } from "@/features/notes/api/notes-client-api";
import type { Canvas } from "@/features/canvas/types";
import type { Page } from "@/features/notes/types";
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

/**
 * A stack with its note and canvas, for client-side views (the IDE). Access to
 * the stack implies access to its pair; a half that fails to load comes back null.
 */
export async function getStackClientApi(
  stackId: string,
): Promise<{ stack: StackWithPair; note: Page | null; canvas: Canvas | null }> {
  const stack = await clientApi.get<StackWithPair>(`/stacks/${stackId}`);
  const [note, canvas] = await Promise.all([
    stack.noteId ? getNoteClientApi(stack.noteId).catch(() => null) : null,
    stack.canvasId ? getCanvasClientApi(stack.canvasId).catch(() => null) : null,
  ]);
  return { stack, note, canvas };
}
