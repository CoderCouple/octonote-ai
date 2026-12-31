import { clientApi } from "@/lib/api/client-fetch";
import { placement } from "@/lib/api/placement";
import type { NoteSummary, Page, PageCreate, PageUpdate } from "../types";

export function createNoteClientApi(workspaceId: string, body: PageCreate) {
  return clientApi.post<Page>(`/workspaces/${workspaceId}/pages`, body);
}

export function updateNoteClientApi(pageId: string, body: PageUpdate) {
  return clientApi.patch<Page>(`/pages/${pageId}`, body);
}

export function deleteNoteClientApi(pageId: string) {
  return clientApi.delete<Page>(`/pages/${pageId}`);
}

export function moveNoteClientApi(pageId: string, projectId: string | null, folderId?: string | null) {
  return clientApi.post<Page>(`/pages/${pageId}/move`, placement(projectId, folderId));
}

export function listNotesClientApi(workspaceId: string) {
  return clientApi.get<NoteSummary[]>(`/workspaces/${workspaceId}/pages`);
}

export function getNoteClientApi(pageId: string) {
  return clientApi.get<Page>(`/pages/${pageId}`);
}
