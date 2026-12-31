import { clientApi } from "@/lib/api/client-fetch";
import { placement } from "@/lib/api/placement";
import type {
  Canvas,
  CanvasCreate,
  CanvasReferenceSummary,
  CanvasSummary,
  CanvasUpdate,
} from "../types";

export function createCanvasClientApi(workspaceId: string, body: CanvasCreate) {
  return clientApi.post<Canvas>(`/workspaces/${workspaceId}/canvases`, body);
}

export function updateCanvasClientApi(canvasId: string, body: CanvasUpdate) {
  return clientApi.patch<Canvas>(`/canvases/${canvasId}`, body);
}

/** People who can be @mentioned in the canvas's comments (editors only). */
export function listCanvasPeopleClientApi(canvasId: string) {
  return clientApi.get<{ id: string; name: string }[]>(`/canvases/${canvasId}/people`);
}

export function deleteCanvasClientApi(canvasId: string) {
  return clientApi.delete<Canvas>(`/canvases/${canvasId}`);
}

export function moveCanvasClientApi(
  canvasId: string,
  projectId: string | null,
  folderId?: string | null,
) {
  return clientApi.post<Canvas>(`/canvases/${canvasId}/move`, placement(projectId, folderId));
}

export function listCanvasesClientApi(workspaceId: string) {
  return clientApi.get<CanvasSummary[]>(`/workspaces/${workspaceId}/canvases`);
}

export function listPickableCanvasesClientApi(workspaceId: string) {
  return clientApi.get<CanvasSummary[]>(
    `/workspaces/${workspaceId}/canvases/pickable`,
  );
}

export function getCanvasSummaryClientApi(canvasId: string) {
  return clientApi.get<CanvasReferenceSummary>(`/canvases/${canvasId}/summary`);
}

export function getCanvasClientApi(canvasId: string) {
  return clientApi.get<Canvas>(`/canvases/${canvasId}`);
}
