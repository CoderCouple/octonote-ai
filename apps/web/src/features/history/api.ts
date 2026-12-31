import { createApiClient } from "@octonote/api-client";
import { env } from "@/env/client";
import { bearerToken, clientApi } from "@/lib/api/client-fetch";
import type { RestoreResult, RevisedKind, Revision, RevisionContent, Version } from "./types";

/** URL segment per kind. */
const SEGMENT: Record<RevisedKind, string> = { page: "pages", canvas: "canvases", deck: "decks" };

/**
 * Restores go out under their own live session id, not the tab's. The live
 * hub drops this tab's own changes, so with the tab's id an editor open on
 * the restored item would never hear about it (and its next autosave would
 * hit 409). With a separate id it reloads in place, as for any other change.
 */
const restoreApi = createApiClient({
  baseUrl: env.NEXT_PUBLIC_API_URL,
  client: () => (navigator.userAgent.includes("OctonoteApp") ? "mobile" : "web"),
  getBearerToken: bearerToken,
  session: `restore-${
    typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2)
  }`,
});

export const historyKeys = {
  all: ["history"] as const,
  versions: (projectId: string) => [...historyKeys.all, "versions", projectId] as const,
  revisions: (kind: RevisedKind, id: string) => [...historyKeys.all, "revisions", kind, id] as const,
  revision: (kind: RevisedKind, id: string, rev: number) => [...historyKeys.all, "revision", kind, id, rev] as const,
};

export function listVersionsApi(projectId: string) {
  return clientApi.get<Version[]>(`/projects/${projectId}/versions`);
}

export function saveVersionApi(projectId: string, message: string) {
  return clientApi.post<Version>(`/projects/${projectId}/versions`, { message });
}

export function listRevisionsApi(kind: RevisedKind, id: string) {
  return clientApi.get<Revision[]>(`/${SEGMENT[kind]}/${id}/revisions`);
}

export function getRevisionApi(kind: RevisedKind, id: string, rev: number) {
  return clientApi.get<RevisionContent>(`/${SEGMENT[kind]}/${id}/revisions/${rev}`);
}

/** The whole version, or only the listed items. */
export function restoreVersionApi(versionId: string, itemIds?: string[]) {
  return restoreApi.post<RestoreResult>(`/versions/${versionId}/restore`, itemIds ? { itemIds } : {});
}

/**
 * Bring one item back to an older revision: a normal content save of that
 * revision's document on top of the current one, so it bumps the revision and
 * a change made meanwhile is refused with 409 instead of being overwritten.
 */
export function restoreRevisionApi(kind: RevisedKind, id: string, content: RevisionContent, baseRevision: number) {
  return restoreApi.patch<{ revision?: number }>(`/${SEGMENT[kind]}/${id}`, {
    document: content.document,
    ...(kind === "page" && typeof content.contentMd === "string" ? { contentMd: content.contentMd } : {}),
    baseRevision,
  });
}
