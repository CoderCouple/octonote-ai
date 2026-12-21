import type { CreateStudioItemInput, MoveStudioItemInput, StudioItem, StudioItemSummary, StudioStats } from "@octonote/shared";
import { clientApi } from "@/lib/api/client-fetch";
import { placement } from "@/lib/api/placement";

export interface StudioList {
  items: StudioItemSummary[];
  stats: StudioStats;
}

/** A note, canvas or stack to use as a source. */
export interface SourceCandidate {
  id: string;
  kind: "note" | "canvas" | "stack";
  title: string;
  updatedAt: string;
  project: string | null;
}

/** React Query keys for interactive components (the sidebar's tree reads the list). */
export const studioKeys = {
  all: ["studio"] as const,
  list: (workspaceId: string) => [...studioKeys.all, "list", workspaceId] as const,
};

/** Put an interactive component in a project (and one of its folders), or take it out of one with null. */
export function moveStudioItemClientApi(id: string, projectId: string | null, folderId?: string | null) {
  return clientApi.post<StudioItem>(
    `/studio/${encodeURIComponent(id)}/move`,
    placement(projectId, folderId) satisfies MoveStudioItemInput,
  );
}

export const studioApi = {
  list: (workspaceId: string) => clientApi.get<StudioList>(`/studio?workspaceId=${encodeURIComponent(workspaceId)}`),
  create: (input: CreateStudioItemInput) => clientApi.post<StudioItem>("/studio", input),
  get: (id: string) => clientApi.get<StudioItem>(`/studio/${encodeURIComponent(id)}`),
  rename: (id: string, title: string) => clientApi.patch<StudioItem>(`/studio/${encodeURIComponent(id)}`, { title }),
  move: moveStudioItemClientApi,
  remove: (id: string) => clientApi.delete<void>(`/studio/${encodeURIComponent(id)}`),
  retry: (id: string) => clientApi.post<StudioItem>(`/studio/${encodeURIComponent(id)}/retry`, {}),
  publish: (id: string, on: boolean) =>
    on ? clientApi.put<StudioItem>(`/studio/${encodeURIComponent(id)}/publish`, {}) : clientApi.delete<StudioItem>(`/studio/${encodeURIComponent(id)}/publish`),
  addToNote: (id: string, body: { noteId?: string; workspaceId?: string }) =>
    clientApi.post<{ id: string; title: string; url: string }>(`/studio/${encodeURIComponent(id)}/note`, body),
  /** Notes, canvases and stacks in the workspace, newest first or matching `q`. */
  sources: (workspaceId: string, q: string) =>
    clientApi.get<SourceCandidate[]>(`/extension/items?workspaceId=${encodeURIComponent(workspaceId)}&limit=30${q ? `&q=${encodeURIComponent(q)}` : ""}`),
};

/** An API error as a person should read it: without the "Octonote API /path 503:" prefix. */
export function errorText(error: unknown): string {
  return String((error as Error)?.message ?? error).replace(/^Octonote API \S+ \d{3}: /, "");
}

/** Errors that a key in Settings → AI fixes. */
export const needsAiKey = (message: string | null | undefined) => !!message && message.includes("Settings → AI");

export const AI_SETTINGS_PATH = "/workspace/settings#ai";
