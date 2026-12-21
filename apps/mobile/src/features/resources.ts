/**
 * The resource kinds as the mobile lists see them, and the API calls
 * behind create / list / delete. Mirrors the web app's library feature.
 */
import {
  accessOf,
  previewFromMarkdown,
  type Access,
  type BillingSummary,
  type ResourceKind as AnyResourceKind,
} from "@octonote/shared";
import * as folderApi from "@octonote/api-client";
import { useQuery } from "@tanstack/react-query";
import type { Href } from "expo-router";
import { useStoredWorkspaceId } from "@/lib/active-workspace";
import { api } from "@/lib/api";

export type { Access };

/** The kinds the app lists and opens. Decks are web-only for now. */
export type ResourceKind = Exclude<AnyResourceKind, "deck">;

export interface ListItem {
  kind: ResourceKind;
  id: string;
  title: string;
  subtitle?: string;
  thumbnailUrl?: string | null;
  /** Who can open it (undefined on the Shared tab). */
  access?: Access;
  /** Name of the project (folder) it's in, if any. */
  projectName?: string | null;
  /** The folder inside its project (fld_…), null at the project's top level. */
  folderId?: string | null;
  /** True when it's public only because its project is published. */
  publishedViaProject?: boolean;
  owner?: string | null;
  sharedCount?: number;
  createdAt: string;
  updatedAt: string;
}

export type WorkspaceRole = "OWNER" | "ADMIN" | "MEMBER";

export interface Membership {
  membership: { id: string; role: WorkspaceRole };
  workspace: { id: string; name: string; slug: string };
}

interface MeResponse {
  user: { id: string; name: string; email: string; avatarUrl?: string | null };
  memberships: Membership[];
}

/** Route for a resource's screen. Same shape as the web app's URLs. */
export const ROUTE = {
  page: (id: string) => `/n/${id}` as const,
  canvas: (id: string) => `/c/${id}` as const,
  stack: (id: string) => `/stack/${id}` as const,
  project: (id: string) => `/project/${id}` as const,
} satisfies Record<ResourceKind, (id: string) => Href>;

export const LABEL: Record<ResourceKind, { one: string; many: string }> = {
  page: { one: "note", many: "Notes" },
  canvas: { one: "canvas", many: "Canvases" },
  stack: { one: "stack", many: "Stacks" },
  project: { one: "project", many: "Projects" },
};

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => api.get<MeResponse>("/me"),
    staleTime: 5 * 60_000,
  });
}

/** The workspace the app is showing: the one picked in Settings, else your first. */
export function useActiveMembership(): Membership | undefined {
  const memberships = useMe().data?.memberships;
  const stored = useStoredWorkspaceId();
  return (
    memberships?.find((m) => m.workspace.id === stored) ?? memberships?.[0]
  );
}

export function useWorkspaceId(): string | undefined {
  return useActiveMembership()?.workspace.id;
}

type Row = Record<string, unknown> & {
  id: string;
  createdAt: string;
  updatedAt: string;
  projectId?: string | null;
  folderId?: string | null;
  linkAccess: "restricted" | "anyone_with_link";
  publishedAt: string | null;
  sharedCount?: number;
};

function snippet(md: unknown, title: string): string | undefined {
  return typeof md === "string"
    ? previewFromMarkdown(md, title, 120) || undefined
    : undefined;
}

interface ProjectInfo {
  name: string;
  publishedAt: string | null;
}

function toItem(
  kind: ResourceKind,
  r: Row,
  projects: Map<string, ProjectInfo>,
  owner?: string | null,
): ListItem {
  const folder = r.projectId ? projects.get(r.projectId) : undefined;
  const parent = folder ? { publishedAt: folder.publishedAt } : null;
  const creator = r.creator as { name: string } | null | undefined;
  return {
    kind,
    id: r.id,
    title: String(r.title ?? r.name ?? "") || "Untitled",
    subtitle:
      kind === "page"
        ? snippet(r.contentMd, String(r.title ?? ""))
        : kind === "stack"
          ? ((r.description as string) ?? "Note + canvas")
          : kind === "project" && r.counts
            ? contentsLabel(
                r.counts as {
                  notes: number;
                  canvases: number;
                  stacks: number;
                },
              )
            : undefined,
    thumbnailUrl: (r.thumbnailUrl as string | null | undefined) ?? null,
    access: accessOf(r, parent),
    projectName: folder?.name ?? null,
    folderId: r.folderId ?? null,
    publishedViaProject: !r.publishedAt && Boolean(folder?.publishedAt),
    owner: owner !== undefined ? owner : (creator?.name ?? null),
    sharedCount: r.sharedCount ?? 0,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

const LIST_PATH: Record<ResourceKind, string> = {
  page: "pages",
  canvas: "canvases",
  stack: "stacks",
  project: "projects",
};

export function useResourceList(kind: ResourceKind) {
  const workspaceId = useWorkspaceId();
  const me = useMe().data;
  return useQuery({
    queryKey: ["list", kind, workspaceId],
    enabled: Boolean(workspaceId),
    queryFn: async () => {
      // Items in a published project are public too, so the project list is needed to label them.
      const [rows, projects] = await Promise.all([
        api.get<Row[]>(`/workspaces/${workspaceId}/${LIST_PATH[kind]}`),
        kind === "project"
          ? Promise.resolve([] as Row[])
          : api.get<Row[]>(`/workspaces/${workspaceId}/projects`),
      ]);
      const info = new Map(
        projects.map((n) => [
          n.id,
          { name: String(n.name ?? ""), publishedAt: n.publishedAt },
        ]),
      );
      // Project rows carry only createdByUserId; name it when it's you.
      const ownerOf = (r: Row) =>
        kind === "project"
          ? r.createdByUserId === me?.user.id
            ? (me?.user.name ?? null)
            : null
          : undefined;
      return rows.map((r) => toItem(kind, r, info, ownerOf(r)));
    },
  });
}

interface SharedRow {
  kind: AnyResourceKind;
  id: string;
  title: string;
  role: "viewer" | "editor";
  sharedAt: string;
}

export function useSharedWithMe() {
  return useQuery({
    queryKey: ["shared-with-me"],
    queryFn: async () => {
      const rows = await api.get<SharedRow[]>("/me/shared");
      // Decks don't open in the app yet, so they stay on the web.
      return rows.flatMap<ListItem>((r) => {
        if (r.kind === "deck") return [];
        const one = LABEL[r.kind].one;
        return [
          {
            kind: r.kind,
            id: r.id,
            title: r.title || "Untitled",
            subtitle: `${one[0]!.toUpperCase()}${one.slice(1)} · ${r.role === "editor" ? "can edit" : "can view"}`,
            createdAt: r.sharedAt,
            updatedAt: r.sharedAt,
          },
        ];
      });
    },
  });
}

/** A folder inside a project. Folders only arrange: access is the project's. */
export interface ProjectFolder {
  id: string;
  projectId: string;
  parentId: string | null;
  name: string;
  position: number;
}

export interface ProjectContents {
  project: {
    id: string;
    name: string;
    workspaceId?: string;
    publishedAt?: string | null;
    myRole?: "viewer" | "editor" | "owner";
  };
  items: ListItem[];
  /** All its folders, flat (parent, then position). */
  folders: ProjectFolder[];
}

export function useProject(id: string) {
  return useQuery({
    queryKey: ["project", id],
    queryFn: async (): Promise<ProjectContents> => {
      const c = await api.get<{
        project: ProjectContents["project"];
        notes: Row[];
        canvases: Row[];
        stacks: Row[];
        folders?: ProjectFolder[];
      }>(`/projects/${id}`);
      const published = new Map([
        [
          c.project.id,
          {
            name: c.project.name,
            publishedAt: c.project.publishedAt ?? null,
          },
        ],
      ]);
      return {
        project: c.project,
        items: [
          ...c.notes.map((r) => toItem("page", r, published)),
          ...c.canvases.map((r) => toItem("canvas", r, published)),
          ...c.stacks.map((r) => toItem("stack", r, published)),
        ],
        folders: c.folders ?? [],
      };
    },
  });
}

/** Creates an "Untitled" resource (optionally in a project, and one of its folders); returns its id. */
export async function createResource(
  kind: ResourceKind,
  workspaceId: string,
  projectId?: string,
  folderId?: string | null,
): Promise<string> {
  const placement = projectId
    ? { projectId, ...(folderId ? { folderId } : {}) }
    : {};
  const body =
    kind === "page"
      ? { title: "Untitled", ...placement }
      : kind === "canvas"
        ? { title: "Untitled canvas", ...placement }
        : kind === "stack"
          ? { name: "Untitled stack", ...placement }
          : { name: "Untitled project" };
  const created = await api.post<{ id: string }>(
    `/workspaces/${workspaceId}/${LIST_PATH[kind]}`,
    body,
  );
  return created.id;
}

/** A folder in a project, at its top level or inside `parentId`. */
export function createFolder(
  projectId: string,
  name: string,
  parentId: string | null,
): Promise<ProjectFolder> {
  return folderApi.createFolder(api, projectId, { name, parentId });
}

export function renameFolder(
  folderId: string,
  name: string,
): Promise<ProjectFolder> {
  return folderApi.renameFolder(api, folderId, name);
}

/** Deletes only the folder: its items and sub-folders move up a level. */
export function deleteFolder(folderId: string): Promise<void> {
  return folderApi.deleteFolder(api, folderId);
}

export async function deleteResource(
  kind: ResourceKind,
  id: string,
): Promise<void> {
  const path = kind === "page" ? "pages" : LIST_PATH[kind];
  await api.delete(`/${path}/${id}`);
}

export async function getTitle(
  kind: "page" | "canvas" | "stack",
  id: string,
): Promise<string> {
  if (kind === "canvas")
    return (await api.get<{ title: string }>(`/canvases/${id}/summary`)).title;
  if (kind === "page")
    return (await api.get<{ title: string }>(`/pages/${id}`)).title;
  return (await api.get<{ name: string }>(`/stacks/${id}`)).name;
}

/* ───────────── Analytics (published-page views) ───────────── */

export type AnalyticsRange = "24h" | "7d" | "30d" | "6mo" | "1y";

export interface Analytics {
  range: AnalyticsRange;
  unit: "hour" | "day" | "week" | "month";
  buckets: { start: string; views: number; visitors: number }[];
  total: number;
  visitors: number;
  previousTotal: number;
  previousVisitors: number;
  allTime: number;
  allTimeVisitors: number;
  /** All-time reader votes on the published page. */
  votes: { up: number; down: number };
  lastViewedAt: string | null;
}

export interface PublishState {
  published: boolean;
  publicUrl: string | null;
  publishedVia: { kind: ResourceKind; id: string; name: string } | null;
}

export function useAnalytics(
  kind: ResourceKind,
  id: string,
  range: AnalyticsRange,
) {
  return useQuery({
    queryKey: ["analytics", kind, id, range],
    queryFn: () =>
      api.get<Analytics>(`/${kind}/${id}/analytics?range=${range}`),
  });
}

export function usePublishState(kind: ResourceKind, id: string) {
  return useQuery({
    queryKey: ["publish", kind, id],
    queryFn: () => api.get<PublishState>(`/${kind}/${id}/publish`),
  });
}

/* ───────────── Home: what you've been working on ───────────── */

export interface RecentEdit {
  kind: ResourceKind;
  id: string;
  lastEditedAt: string;
}

/** Your own last edit per item (from the audit log), keyed "kind:id". */
export function useRecentEdits() {
  const workspaceId = useWorkspaceId();
  return useQuery({
    queryKey: ["recent", workspaceId],
    enabled: Boolean(workspaceId),
    queryFn: async () => {
      const rows = await api.get<RecentEdit[]>(
        `/workspaces/${workspaceId}/recent`,
      );
      return new Map(rows.map((r) => [`${r.kind}:${r.id}`, r.lastEditedAt]));
    },
  });
}

/* ───────────── Plan & billing ───────────── */

export function useBilling() {
  const workspaceId = useWorkspaceId();
  return useQuery({
    queryKey: ["billing", workspaceId],
    enabled: Boolean(workspaceId),
    queryFn: () =>
      api.get<BillingSummary>(`/workspaces/${workspaceId}/billing`),
  });
}

/** "3 notes · 1 canvas · 2 stacks" — what a project holds (as on web). */
function contentsLabel(c: {
  notes: number;
  canvases: number;
  stacks: number;
}) {
  const part = (n: number, one: string, many: string) =>
    n ? `${n} ${n === 1 ? one : many}` : null;
  return (
    [
      part(c.notes, "note", "notes"),
      part(c.canvases, "canvas", "canvases"),
      part(c.stacks, "stack", "stacks"),
    ]
      .filter(Boolean)
      .join(" · ") || "Empty"
  );
}
