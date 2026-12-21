"use client";

import type { FolderDto } from "@octonote/api-client";
import { buildFolderTree } from "@octonote/shared";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { listProjectFoldersClientApi, listWorkspaceFoldersClientApi } from "../api/folders-client-api";
import { folderKeys } from "../constants";

/**
 * One project's folders, flat and as a tree. `initial` is what the server
 * already sent with the project's contents, so the page draws at once.
 */
export function useFolderTree(projectId: string, initial?: FolderDto[]) {
  const query = useQuery({
    queryKey: folderKeys.project(projectId),
    queryFn: () => listProjectFoldersClientApi(projectId),
    initialData: initial,
  });
  const folders = useMemo(() => query.data ?? [], [query.data]);
  const tree = useMemo(() => buildFolderTree(folders), [folders]);
  return { folders, tree, isPending: query.isPending };
}

/** Every folder in the workspace in one query (the side menu, the move dialog). */
export function useWorkspaceFolders(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: folderKeys.workspace(workspaceId),
    queryFn: () => listWorkspaceFoldersClientApi(workspaceId),
    enabled,
  });
}

/** After any folder change: every folder list (project page, side menu, pickers) reloads. */
export function useInvalidateFolders() {
  const queryClient = useQueryClient();
  return useCallback(() => queryClient.invalidateQueries({ queryKey: folderKeys.all }), [queryClient]);
}

/** The workspace's item lists, which the side menu groups by project and folder (after items move). */
export function invalidateItemLists(queryClient: QueryClient) {
  return queryClient.invalidateQueries({
    predicate: (q) => ["notes", "canvases", "stacks", "decks", "studio"].includes(q.queryKey[0] as string),
  });
}
