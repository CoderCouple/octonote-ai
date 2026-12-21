/**
 * Inside a project (folder) — mirrors the web page: a header (name, item
 * count, last updated, published), All / Notes / Canvases / Stacks tabs with
 * counts, sorting, and + to add a note, canvas or stack to the project.
 */
import { useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Folder, Plus } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { ActionSheet } from "@/components/action-sheet";
import { FilterBar, type Tab } from "@/components/filter-bar";
import { HeaderIconButton } from "@/components/header-buttons";
import { ResourceList } from "@/components/resource-list";
import {
  createResource,
  LABEL,
  ROUTE,
  useProject,
  useWorkspaceId,
  type ListItem,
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
  const { id } = useLocalSearchParams<{ id: string }>();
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
  const canEdit =
    pj.data?.project.myRole === "editor" ||
    pj.data?.project.myRole === "owner";
  const items = useMemo(() => pj.data?.items ?? [], [pj.data]);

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
      const newId = await createResource(kind, target, id);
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

  const name = pj.data?.project.name ?? "";
  const meta = [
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
                  label="Add to project"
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
        emptyKind={items.length ? undefined : "project"}
        emptyText={
          items.length
            ? `No ${KIND_TABS.find((t) => t.key === tab)!.label.toLowerCase()} in this project.`
            : "This project is empty. Add notes, canvases and stacks — they're shared and published along with the project."
        }
        emptyAction={
          canEdit
            ? { label: "Add to project", onPress: () => setAddOpen(true) }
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
                  <Text style={[styles.meta, { color: c.textSecondary }]}>
                    {meta}
                  </Text>
                </View>
              </View>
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
        title="Add to project"
        onClose={() => setAddOpen(false)}
        options={CHILD_KINDS.map((kind) => ({
          label: `New ${LABEL[kind].one}`,
          onPress: () => void create(kind),
        }))}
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
});
