/**
 * Inside a project — mirrors the web page: a header (name, item count, last
 * updated, published), the folders at this level, All / Notes / Canvases /
 * Stacks tabs with counts, sorting, and + to add a folder, note, canvas or
 * stack here. `?folder=fld_…` opens one of its folders (the same screen,
 * pushed again); the folder is view state only, access is the project's.
 * Long-press a folder to rename or delete it (what's inside moves up a level).
 */
import { useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { folderPath, MAX_FOLDER_DEPTH } from "@octonote/shared";
import { ChevronRight, Folder, Plus } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { ActionSheet } from "@/components/action-sheet";
import { NamePrompt } from "@/components/name-prompt";
import { FilterBar, type Tab } from "@/components/filter-bar";
import { HeaderIconButton } from "@/components/header-buttons";
import { ResourceList } from "@/components/resource-list";
import {
  createFolder,
  createResource,
  deleteFolder,
  LABEL,
  renameFolder,
  ROUTE,
  useProject,
  useWorkspaceId,
  type ListItem,
  type ProjectFolder,
} from "@/features/resources";
import { useListView } from "@/lib/list-view";
import { usePalette } from "@/lib/theme";
import { handlePlanLimit } from "@/lib/upgrade";

type KindTab = "all" | "page" | "canvas" | "stack";
type ChildKind = "page" | "canvas" | "stack";
type SortKey = "updated-desc" | "updated-asc" | "name-asc" | "name-desc";

const KIND_TABS: { key: KindTab; label: string }[] = [
  { key: "all", label: "All" },
  { key: "page", label: "Notes" },
  { key: "canvas", label: "Canvases" },
  { key: "stack", label: "Stacks" },
];
const SORTS: { key: SortKey; label: string; short: string }[] = [
  { key: "updated-desc", label: "Updated (newest)", short: "Newest" },
  { key: "updated-asc", label: "Updated (oldest)", short: "Oldest" },
  { key: "name-asc", label: "Name (A → Z)", short: "A → Z" },
  { key: "name-desc", label: "Name (Z → A)", short: "Z → A" },
];
const CHILD_KINDS: ChildKind[] = ["page", "canvas", "stack"];

export default function ProjectScreen() {
  const { id, folder: folderParam } = useLocalSearchParams<{
    id: string;
    folder?: string;
  }>();
  const router = useRouter();
  const qc = useQueryClient();
  const c = usePalette();
  const workspaceId = useWorkspaceId();
  const pj = useProject(id);
  const [tab, setTab] = useState<KindTab>("all");
  const [sortKey, setSortKey] = useState<SortKey>("updated-desc");
  const [sortOpen, setSortOpen] = useState(false);
  const [view, setView] = useListView("project-contents");
  const [addOpen, setAddOpen] = useState(false);
  const [naming, setNaming] = useState<
    { mode: "create" } | { mode: "rename"; folder: ProjectFolder } | null
  >(null);
  const [folderMenu, setFolderMenu] = useState<ProjectFolder | null>(null);
  const canEdit =
    pj.data?.project.myRole === "editor" ||
    pj.data?.project.myRole === "owner";
  const folders = useMemo(() => pj.data?.folders ?? [], [pj.data]);
  // A folder that's gone (deleted elsewhere) shows the project's top level.
  const current = folders.find((f) => f.id === folderParam) ?? null;
  const trail = useMemo(
    () => (current ? folderPath(folders, current.id) : []),
    [folders, current],
  );
  const childFolders = useMemo(
    () =>
      folders
        .filter((f) => f.parentId === (current?.id ?? null))
        .sort(
          (a, b) =>
            a.position - b.position ||
            a.name.localeCompare(b.name, undefined, { numeric: true }),
        ),
    [folders, current],
  );
  const known = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);
  // Only what's directly here; items in an unknown folder count as top level.
  const items = useMemo(
    () =>
      (pj.data?.items ?? []).filter((i) => {
        const at = i.folderId && known.has(i.folderId) ? i.folderId : null;
        return at === (current?.id ?? null);
      }),
    [pj.data, known, current],
  );
  const canNest = trail.length < MAX_FOLDER_DEPTH;

  // iOS drops a modal opened while the action sheet is still closing.
  const afterSheet = (fn: () => void) => setTimeout(fn, 350);
  const refresh = () => qc.invalidateQueries({ queryKey: ["project", id] });

  function failed(title: string, e: unknown) {
    Alert.alert(title, e instanceof Error ? e.message : String(e));
  }

  async function saveFolderName(name: string) {
    try {
      if (naming?.mode === "rename") await renameFolder(naming.folder.id, name);
      else await createFolder(id, name, current?.id ?? null);
      await refresh();
    } catch (e) {
      failed(naming?.mode === "rename" ? "Couldn't rename" : "Couldn't create", e);
      throw e;
    }
  }

  function confirmDeleteFolder(f: ProjectFolder) {
    Alert.alert(
      `Delete “${f.name}”?`,
      "Only the folder is deleted. What's inside moves up a level.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await deleteFolder(f.id);
              await refresh();
            } catch (e) {
              failed("Couldn't delete", e);
            }
          },
        },
      ],
    );
  }

  const tabs: Tab<KindTab>[] = KIND_TABS.map((t) => ({
    ...t,
    count:
      t.key === "all"
        ? items.length
        : items.filter((i) => i.kind === t.key).length,
  }));

  const visible = useMemo(() => {
    const rows = tab === "all" ? items : items.filter((i) => i.kind === tab);
    const by: Record<SortKey, (a: ListItem, b: ListItem) => number> = {
      "updated-desc": (a, b) => b.updatedAt.localeCompare(a.updatedAt),
      "updated-asc": (a, b) => a.updatedAt.localeCompare(b.updatedAt),
      "name-asc": (a, b) => a.title.localeCompare(b.title),
      "name-desc": (a, b) => b.title.localeCompare(a.title),
    };
    return [...rows].sort(by[sortKey]);
  }, [items, tab, sortKey]);

  const lastUpdated = items.reduce<string | null>(
    (max, i) => (!max || i.updatedAt > max ? i.updatedAt : max),
    null,
  );

  async function create(kind: ChildKind) {
    // New items go in the project's own workspace, not necessarily the active one.
    const target = pj.data?.project.workspaceId ?? workspaceId;
    if (!target) return;
    try {
      const newId = await createResource(kind, target, id, current?.id);
      void qc.invalidateQueries({ queryKey: ["project", id] });
      router.push(ROUTE[kind](newId));
    } catch (e) {
      if (handlePlanLimit(e)) return;
      Alert.alert(
        "Couldn't create",
        e instanceof Error ? e.message : String(e),
      );
    }
  }

  const projectName = pj.data?.project.name ?? "";
  const name = current ? current.name : projectName;
  const meta = [
    childFolders.length
      ? `${childFolders.length} ${childFolders.length === 1 ? "folder" : "folders"}`
      : null,
    `${items.length} ${items.length === 1 ? "item" : "items"}`,
    lastUpdated
      ? `Updated ${new Date(lastUpdated).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
      : null,
    pj.data?.project.publishedAt ? "Published" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <Stack.Screen
        options={{
          title: name,
          headerRight: canEdit
            ? () => (
                <HeaderIconButton
                  sf="plus"
                  icon={Plus}
                  label={current ? "Add to folder" : "Add to project"}
                  onPress={() => setAddOpen(true)}
                />
              )
            : undefined,
        }}
      />
      <ResourceList
        view={view}
        readOnly={!canEdit}
        items={pj.data ? visible : undefined}
        loading={pj.isLoading}
        refreshing={pj.isRefetching}
        onRefresh={() => void pj.refetch()}
        error={pj.error}
        emptyKind={items.length || childFolders.length ? undefined : "project"}
        emptyText={
          items.length
            ? `No ${KIND_TABS.find((t) => t.key === tab)!.label.toLowerCase()} ${current ? "in this folder" : "in this project"}.`
            : childFolders.length
              ? ""
              : current
                ? "This folder is empty. Add notes, canvases, stacks or folders to it."
                : "This project is empty. Add notes, canvases and stacks — they're shared and published along with the project."
        }
        emptyAction={
          canEdit
            ? {
                label: current ? "Add to folder" : "Add to project",
                onPress: () => setAddOpen(true),
              }
            : undefined
        }
        header={
          pj.data ? (
            <View>
              <View style={styles.head}>
                <View
                  style={[
                    styles.icon,
                    { backgroundColor: c.fill, borderColor: c.separator },
                  ]}
                >
                  <Folder size={22} color={c.textStrong} strokeWidth={1.8} />
                </View>
                <View style={styles.headText}>
                  <Text
                    numberOfLines={2}
                    style={[styles.name, { color: c.textStrong }]}
                  >
                    {name || "Untitled project"}
                  </Text>
                  {current ? (
                    <Text
                      numberOfLines={1}
                      style={[styles.meta, { color: c.textSecondary }]}
                    >
                      {[projectName || "Untitled project", ...trail.slice(0, -1).map((f) => f.name)].join(" › ")}
                    </Text>
                  ) : null}
                  <Text style={[styles.meta, { color: c.textSecondary }]}>
                    {meta}
                  </Text>
                </View>
              </View>
              {childFolders.length ? (
                <View
                  style={[styles.folders, { borderColor: c.separator }]}
                >
                  {childFolders.map((f, i) => (
                    <Pressable
                      key={f.id}
                      onPress={() =>
                        router.push({
                          pathname: "/project/[id]",
                          params: { id, folder: f.id },
                        })
                      }
                      onLongPress={canEdit ? () => setFolderMenu(f) : undefined}
                      accessibilityRole="button"
                      accessibilityLabel={`Folder ${f.name}`}
                      accessibilityHint={canEdit ? "Long-press to rename or delete" : undefined}
                      style={({ pressed }) => [
                        styles.folderRow,
                        i > 0 && {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderColor: c.separator,
                        },
                        { backgroundColor: pressed ? c.pressed : "transparent" },
                      ]}
                    >
                      <Folder size={20} color={c.textSecondary} strokeWidth={1.8} />
                      <Text
                        numberOfLines={1}
                        style={[styles.folderName, { color: c.textStrong }]}
                      >
                        {f.name}
                      </Text>
                      <ChevronRight size={18} color={c.textSubtle} />
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {items.length ? (
                <FilterBar
                  tabs={tabs}
                  active={tab}
                  onSelect={setTab}
                  sortLabel={SORTS.find((s) => s.key === sortKey)!.short}
                  onSort={() => setSortOpen(true)}
                  view={view}
                  onView={setView}
                />
              ) : null}
            </View>
          ) : null
        }
      />
      <ActionSheet
        visible={addOpen}
        title={current ? `Add to ${current.name}` : "Add to project"}
        onClose={() => setAddOpen(false)}
        options={[
          ...(canNest
            ? [{ label: "New folder", onPress: () => afterSheet(() => setNaming({ mode: "create" })) }]
            : []),
          ...CHILD_KINDS.map((kind) => ({
            label: `New ${LABEL[kind].one}`,
            onPress: () => void create(kind),
          })),
        ]}
      />
      <ActionSheet
        visible={folderMenu !== null}
        title={folderMenu?.name}
        onClose={() => setFolderMenu(null)}
        options={
          folderMenu
            ? [
                {
                  label: "Rename",
                  onPress: () => afterSheet(() => setNaming({ mode: "rename", folder: folderMenu })),
                },
                {
                  label: "Delete folder",
                  destructive: true,
                  onPress: () => confirmDeleteFolder(folderMenu),
                },
              ]
            : []
        }
      />
      <NamePrompt
        visible={naming !== null}
        title={naming?.mode === "rename" ? "Rename folder" : "New folder"}
        initial={naming?.mode === "rename" ? naming.folder.name : ""}
        placeholder="Folder name"
        confirmLabel={naming?.mode === "rename" ? "Save" : "Create"}
        onSubmit={saveFolderName}
        onClose={() => setNaming(null)}
      />
      <ActionSheet
        visible={sortOpen}
        title="Sort by"
        onClose={() => setSortOpen(false)}
        options={SORTS.map((s) => ({
          label: s.label,
          selected: s.key === sortKey,
          onPress: () => setSortKey(s.key),
        }))}
      />
    </>
  );
}

const styles = StyleSheet.create({
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
  },
  icon: {
    width: 48,
    height: 48,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  headText: { flex: 1, gap: 2 },
  name: { fontSize: 22, fontWeight: "700", letterSpacing: -0.3 },
  meta: { fontSize: 14 },
  folders: {
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  folderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  folderName: { flex: 1, fontSize: 16, fontWeight: "500" },
});
