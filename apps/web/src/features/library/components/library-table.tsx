"use client";

/**
 * The list screen for notes, canvases, stacks, projects and Shared:
 * four stat cards, access tabs with counts, sort, a table or a grid of
 * cards (each reader's choice, remembered per list) and pagination.
 * Pure white surfaces (Notion-style); structure comes from hairline borders.
 */
import {
  ArrowUpDown,
  ArrowUpRight,
  BarChart3,
  Folder,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  FileText,
  FolderInput,
  Columns2,
  Globe,
  LayoutGrid,
  Link2,
  List,
  Lock,
  MoreHorizontal,
  Presentation,
  Trash2,
  TrendingDown,
  TrendingUp,
  Users,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import { EmptyTableState, type EmptyKind } from "@/components/empty-state";
import { AnalyticsSheet } from "@/features/analytics";
import { ThumbnailBackfill } from "@/features/canvas/components/thumbnail-backfill";
import { thumbnailIsStale } from "@/features/canvas/constants";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  KIND_LABEL,
  RESOURCE_PATH,
  type ResourceKind,
} from "@/features/sharing";
import { libraryStats, type Access } from "@octonote/shared";
import { cn } from "@/lib/utils";
import { moveStudioItemClientApi, studioApi, studioKeys } from "@/features/studio/api";
import { deleteResource, moveResource } from "../operations";
import { DELETE_COPY } from "./resource-list";
import { invalidateItemLists } from "@/features/folders/hooks/use-folder-tree";
import { MoveToProjectDialog } from "./move-to-project-dialog";
import {
  dropClasses,
  isDragKeyUp,
  useFolderDraggable,
  useFolderDroppable,
} from "@/features/folders/components/folder-dnd";

export type { Access };

/** A folder inside a project, listed before the items (opens in place, never a link). */
export interface LibraryFolder {
  id: string;
  name: string;
  /** Items directly inside it. */
  itemCount: number;
  /** Sub-folders directly inside it. */
  folderCount: number;
  updatedAt: string;
}

/**
 * Drag and drop inside a project page: rows and cards drag onto folders
 * (the page wraps the table in FolderDnd, which does the moves).
 */
export interface LibraryDnd {
  projectId: string;
  canDragRow: (row: LibraryRow) => boolean;
  /** Folders can be dragged (into each other, and reordered). */
  canDragFolders: boolean;
}
const DndConfig = createContext<LibraryDnd | null>(null);

/** What a row can be: a resource, or an interactive component ("studio" in code). */
export type LibraryKind = ResourceKind | "studio";

export interface LibraryRow {
  kind: LibraryKind;
  id: string;
  title: string;
  /** Muted line under the name: a content preview, a description… */
  subtitle?: string;
  thumbnailUrl?: string | null;
  projectId?: string | null;
  projectName?: string | null;
  /** The folder of its project it sits in; null at the top level. */
  folderId?: string | null;
  access: Access;
  /** Set when public only because its project is published. */
  publishedVia?: string | null;
  sharedCount: number;
  owner: string | null;
  createdAt: string;
  updatedAt: string;
  /** Shared page: the viewer's role instead of the item's access. */
  roleLabel?: string;
  /** Interactive components: their own format's icon and name ("Quiz", "Mind map"…). */
  kindIcon?: LucideIcon;
  kindName?: string;
  /** No move/delete on this row (an interactive component someone else made). */
  noActions?: boolean;
}

type AccessFilter = "all" | "private" | "shared" | "public";
type KindFilter = "all" | "page" | "canvas" | "stack" | "deck" | "studio";
type Filter = AccessFilter | KindFilter;

const ACCESS_TABS: [AccessFilter, string][] = [
  ["all", "All"],
  ["private", "Private"],
  ["shared", "Shared"],
  ["public", "Published"],
];
const KIND_TABS: [KindFilter, string][] = [
  ["all", "All"],
  ["page", "Notes"],
  ["canvas", "Canvases"],
  ["stack", "Stacks"],
  ["deck", "Decks"],
  ["studio", "Interactivity"],
];
export type SortKey = "updated-desc" | "updated-asc" | "name-asc" | "name-desc";

/** By name the way people number things: "ch2" before "ch10", case ignored. */
export const byName = (a: string, b: string) =>
  (a || "Untitled").localeCompare(b || "Untitled", undefined, { numeric: true, sensitivity: "base" });

const SORTS: { key: SortKey; label: string }[] = [
  { key: "updated-desc", label: "Updated (newest)" },
  { key: "updated-asc", label: "Updated (oldest)" },
  { key: "name-asc", label: "Name (A → Z)" },
  { key: "name-desc", label: "Name (Z → A)" },
];

const KIND_ICON: Record<LibraryKind, LucideIcon> = {
  page: FileText,
  canvas: LayoutGrid,
  stack: Columns2,
  project: Folder,
  deck: Presentation,
  studio: WandSparkles,
};

const KIND_NAME: Record<LibraryKind, string> = {
  page: "Note",
  canvas: "Canvas",
  stack: "Stack",
  project: "Project",
  deck: "Deck",
  studio: "Interactive component",
};

const iconOf = (row: LibraryRow) => row.kindIcon ?? KIND_ICON[row.kind];
const kindNameOf = (row: LibraryRow) => row.kindName ?? KIND_NAME[row.kind];
const hrefOf = (row: LibraryRow) =>
  row.kind === "studio"
    ? `/workspace/interactivity/${row.id}`
    : RESOURCE_PATH[row.kind](row.id);

const ACCESS: Record<Access, { label: string; icon: typeof Lock }> = {
  public: { label: "Published", icon: Globe },
  link: { label: "Anyone with link", icon: Link2 },
  shared: { label: "Shared", icon: Users },
  private: { label: "Private", icon: Lock },
};

function matches(row: LibraryRow, filter: Filter) {
  if (filter === "all") return true;
  if (
    filter === "page" ||
    filter === "canvas" ||
    filter === "stack" ||
    filter === "deck" ||
    filter === "studio"
  )
    return row.kind === filter;
  if (filter === "public") return row.access === "public";
  if (filter === "shared")
    return row.access === "shared" || row.access === "link";
  return row.access === "private";
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });

interface LibraryTableProps {
  workspaceId: string;
  rows: LibraryRow[];
  /** Plural noun for counts and copy, e.g. "notes". */
  noun: string;
  emptyMessage: string;
  /** Picture shown under the empty message. */
  emptyKind: EmptyKind;
  /** Usually a CreateButton. */
  createAction?: ReactNode;
  /** Shared page: open-only rows, "Your access" column, no project/owner tabs. */
  readOnly?: boolean;
  /** Projects can't sit in a project, so their page hides that column. */
  hideProjectColumn?: boolean;
  /** Inside a project: tabs by type instead of access, a Type column, no stat cards. */
  mixedKinds?: boolean;
  /** Analytics / move / delete per row. Off for the Shared page and project viewers. */
  rowActions?: boolean;
  /** Rendered above the tabs (e.g. the project's title block). */
  header?: ReactNode;
  /** The sort shown first; projects open sorted by name. */
  defaultSort?: SortKey;
  /** Inside a project: the open level's folders, listed first (on the first page). */
  folders?: LibraryFolder[];
  onOpenFolder?: (folderId: string) => void;
  /** A folder's menu entries (rename, move, delete); the caller owns the dialogs. */
  folderMenu?: (folder: LibraryFolder) => ReactNode;
  /** The item move action's name: "Move to folder" inside a project. */
  moveLabel?: string;
  /** Drag rows and folders onto folders (inside a FolderDnd). */
  dnd?: LibraryDnd;
}

export function LibraryTable({
  workspaceId,
  rows,
  noun,
  emptyMessage,
  emptyKind,
  createAction,
  readOnly = false,
  hideProjectColumn = false,
  mixedKinds = false,
  rowActions = !readOnly,
  header,
  defaultSort = "updated-desc",
  folders = [],
  onOpenFolder,
  folderMenu,
  moveLabel = "Move to project",
  dnd,
}: LibraryTableProps) {
  const tabs = mixedKinds ? KIND_TABS : ACCESS_TABS;
  const [filter, setFilter] = useState<Filter>("all");
  const [sortKey, setSortKey] = useState<SortKey>(defaultSort);
  const [pageSize, setPageSize] = useState(10);
  const [pageIndex, setPageIndex] = useState(0);
  const [view, setView] = useListView(noun);
  // An empty list keeps the table's empty state (its skeleton rows).
  const shownView = pageRows0Empty(rows, filter) && folders.length === 0 ? "table" : view;

  const counts = useMemo(
    () =>
      Object.fromEntries(
        tabs.map(([key]) => [key, rows.filter((r) => matches(r, key)).length]),
      ) as Record<Filter, number>,
    [rows, tabs],
  );

  const visible = useMemo(() => {
    const list = rows.filter((r) => matches(r, filter));
    const by = {
      "updated-desc": (a: LibraryRow, b: LibraryRow) =>
        b.updatedAt.localeCompare(a.updatedAt),
      "updated-asc": (a: LibraryRow, b: LibraryRow) =>
        a.updatedAt.localeCompare(b.updatedAt),
      "name-asc": (a: LibraryRow, b: LibraryRow) => byName(a.title, b.title),
      "name-desc": (a: LibraryRow, b: LibraryRow) => byName(b.title, a.title),
    }[sortKey];
    return [...list].sort(by);
  }, [rows, filter, sortKey]);

  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const page = Math.min(pageIndex, pageCount - 1);
  const pageRows = visible.slice(page * pageSize, page * pageSize + pageSize);
  // Folders in the order given (the project's own, which people can drag to change),
  // on the first page only (like a file browser, above the files).
  const shownFolders = page === 0 ? folders : [];
  const openFolder = (id: string) => onOpenFolder?.(id);
  const setFilterAndReset = (f: Filter) => {
    setFilter(f);
    setPageIndex(0);
  };

  return (
    <DndConfig.Provider value={dnd ?? null}>
    {/* min-h-full + flex-1 on the table card: the card always reaches the bottom of the screen. */}
    <div className="flex min-h-full flex-col gap-6 px-4 py-6 lg:px-6">
      {readOnly ? null : (
        <ThumbnailBackfill
          canvasIds={rows
            .filter(
              (r) =>
                (r.kind === "canvas" || r.kind === "stack") &&
                thumbnailIsStale(r.thumbnailUrl),
            )
            .map((r) => r.id)}
        />
      )}
      {header}
      {readOnly || mixedKinds ? null : <StatCards rows={rows} noun={noun} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        {readOnly ? (
          <p className="text-muted-foreground text-sm">
            {rows.length} item{rows.length === 1 ? "" : "s"} shared with you
          </p>
        ) : (
          <div
            role="tablist"
            aria-label={mixedKinds ? "Filter by type" : "Filter by access"}
            className="flex flex-wrap items-center gap-1"
          >
            {tabs.map(([key, label]) => (
              <button
                key={key}
                role="tab"
                aria-selected={filter === key}
                onClick={() => setFilterAndReset(key)}
                className={cn(
                  "flex h-9 items-center gap-2 rounded-md px-3.5 text-sm font-medium transition-colors",
                  filter === key
                    ? "text-foreground-strong bg-accent"
                    : "text-muted-foreground hover:text-foreground-strong hover:bg-accent/60",
                )}
              >
                {label}
                <span
                  className={cn(
                    "grid h-6 min-w-6 place-items-center rounded-full px-1.5 text-xs tabular-nums",
                    filter === key
                      ? "bg-foreground-strong text-background"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {counts[key]}
                </span>
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="gap-2">
                <ArrowUpDown className="size-4" />
                <span className="hidden sm:inline">
                  {SORTS.find((s) => s.key === sortKey)?.label}
                </span>
                <span className="sm:hidden">Sort</span>
                <ChevronDown className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {SORTS.map((s) => (
                <DropdownMenuItem
                  key={s.key}
                  onSelect={() => setSortKey(s.key)}
                  className={cn(sortKey === s.key && "bg-accent font-medium")}
                >
                  {s.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <ViewToggle value={view} onChange={setView} />
          {createAction}
        </div>
      </div>

      <div
        className={cn(
          "flex flex-1 flex-col",
          shownView === "table" && "bg-card overflow-hidden rounded-xl border",
        )}
      >
        {shownView === "grid" ? (
          <TooltipProvider delayDuration={200}>
            {shownFolders.length ? (
              <ul className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {shownFolders.map((f) => (
                  <FolderCard key={f.id} folder={f} onOpen={openFolder} menu={folderMenu?.(f)} />
                ))}
              </ul>
            ) : null}
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {pageRows.map((row) => (
                <Card
                  key={`${row.kind}:${row.id}`}
                  row={row}
                  workspaceId={workspaceId}
                  showKind={mixedKinds}
                  actions={rowActions}
                  moveLabel={moveLabel}
                />
              ))}
            </ul>
          </TooltipProvider>
        ) : (
          <TooltipProvider delayDuration={200}>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="text-muted-foreground h-11 pl-4 font-medium">
                    Name
                  </TableHead>
                  {mixedKinds ? (
                    <TableHead className="text-muted-foreground hidden font-medium sm:table-cell">
                      Type
                    </TableHead>
                  ) : null}
                  <TableHead className="text-muted-foreground font-medium">
                    {readOnly ? "Your access" : "Access"}
                  </TableHead>
                  {readOnly ? null : (
                    <>
                      {hideProjectColumn ? null : (
                        <TableHead className="text-muted-foreground hidden font-medium md:table-cell">
                          Project
                        </TableHead>
                      )}
                      <TableHead className="text-muted-foreground hidden font-medium lg:table-cell">
                        Owner
                      </TableHead>
                      <TableHead className="text-muted-foreground hidden font-medium lg:table-cell">
                        Shared with
                      </TableHead>
                    </>
                  )}
                  <TableHead className="text-muted-foreground font-medium">
                    {readOnly ? "Shared" : "Updated"}
                  </TableHead>
                  <TableHead className="w-36 pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shownFolders.map((f) => (
                  <FolderRow
                    key={f.id}
                    folder={f}
                    onOpen={openFolder}
                    menu={folderMenu?.(f)}
                    readOnly={readOnly}
                    showProject={!hideProjectColumn}
                    showKind={mixedKinds}
                  />
                ))}
                {pageRows.map((row) => (
                  <Row
                    key={`${row.kind}:${row.id}`}
                    row={row}
                    workspaceId={workspaceId}
                    readOnly={readOnly}
                    showProject={!hideProjectColumn}
                    showKind={mixedKinds}
                    actions={rowActions}
                    moveLabel={moveLabel}
                  />
                ))}
              </TableBody>
            </Table>
          </TooltipProvider>
        )}
        {pageRows.length === 0 ? (
          <div className="flex flex-1 items-center justify-center">
            {rows.length === 0 && folders.length > 0 ? (
              <p className="text-muted-foreground py-12 text-sm">
                No {noun} here yet, only folders.
              </p>
            ) : rows.length === 0 ? (
              <EmptyTableState
                kind={emptyKind}
                message={emptyMessage}
                action={createAction}
              />
            ) : (
              <p className="text-muted-foreground py-12 text-sm">
                No {noun} match this filter.
              </p>
            )}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
        <p className="text-muted-foreground">
          {visible.length} of {rows.length} {noun}
        </p>
        <div className="flex items-center gap-6">
          <div className="hidden items-center gap-2 lg:flex">
            <span className="font-medium">Rows per page</span>
            <Select
              value={`${pageSize}`}
              onValueChange={(v) => {
                setPageSize(Number(v));
                setPageIndex(0);
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-20"
                aria-label="Rows per page"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent side="top">
                {[10, 20, 50].map((n) => (
                  <SelectItem key={n} value={`${n}`}>
                    {n}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <span className="font-medium">
            Page {page + 1} of {pageCount}
          </span>
          <div className="flex items-center gap-1">
            <PagerButton
              label="First page"
              onClick={() => setPageIndex(0)}
              disabled={page === 0}
              className="hidden lg:flex"
            >
              <ChevronsLeft className="size-4" />
            </PagerButton>
            <PagerButton
              label="Previous page"
              onClick={() => setPageIndex(page - 1)}
              disabled={page === 0}
            >
              <ChevronLeft className="size-4" />
            </PagerButton>
            <PagerButton
              label="Next page"
              onClick={() => setPageIndex(page + 1)}
              disabled={page >= pageCount - 1}
            >
              <ChevronRight className="size-4" />
            </PagerButton>
            <PagerButton
              label="Last page"
              onClick={() => setPageIndex(pageCount - 1)}
              disabled={page >= pageCount - 1}
              className="hidden lg:flex"
            >
              <ChevronsRight className="size-4" />
            </PagerButton>
          </div>
        </div>
      </div>
    </div>
    </DndConfig.Provider>
  );
}

/** Drag a row or card (inside a project page with drag and drop). */
function useRowDrag(row: LibraryRow, icon: LucideIcon) {
  const dnd = useContext(DndConfig);
  return useFolderDraggable(
    `item:${row.kind}:${row.id}`,
    {
      subject: { type: "item", projectId: row.projectId ?? null, folderId: row.folderId ?? null },
      label: row.title || "Untitled",
      icon,
      payload: row,
    },
    !dnd || !dnd.canDragRow(row),
  );
}

/** A folder row or card: dragged (when allowed) and dropped onto. */
function useFolderDnd(folder: LibraryFolder, axis: "x" | "y") {
  const dnd = useContext(DndConfig);
  const drag = useFolderDraggable(
    `folder:${folder.id}`,
    {
      subject: { type: "folder", projectId: dnd?.projectId ?? "", folderId: folder.id },
      label: folder.name,
      icon: Folder,
    },
    !dnd || !dnd.canDragFolders,
  );
  const drop = useFolderDroppable(
    `into:${folder.id}`,
    { target: { projectId: dnd?.projectId ?? null, folderId: folder.id }, label: folder.name, edges: axis },
    !dnd,
  );
  return {
    drag,
    drop,
    ref: (node: HTMLElement | null) => {
      drag.setNodeRef(node);
      drop.setNodeRef(node);
    },
  };
}

function PagerButton({
  label,
  className,
  ...props
}: {
  label: string;
  className?: string;
  onClick: () => void;
  disabled: boolean;
  children: ReactNode;
}) {
  return (
    <Button
      variant="outline"
      size="icon"
      className={cn("size-8", className)}
      aria-label={label}
      {...props}
    />
  );
}

/* ───────────── Stat cards ───────────── */

function StatCards({ rows, noun }: { rows: LibraryRow[]; noun: string }) {
  const tiles = libraryStats(rows, noun);

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {tiles.map((t) => {
        const Trend = t.up ? TrendingUp : TrendingDown;
        return (
          <div
            key={t.label}
            className="bg-card rounded-xl border p-5 shadow-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-muted-foreground text-sm">{t.label}</p>
              <span className="text-foreground flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-medium tabular-nums">
                <Trend className="size-3" />
                {t.badge}
              </span>
            </div>
            <p className="text-foreground-strong mt-1 text-3xl font-semibold tabular-nums">
              {t.value.toLocaleString()}
            </p>
            <p className="text-foreground-strong mt-5 flex items-center gap-1.5 text-sm font-medium">
              {t.bold}
              <Trend className="size-3.5" />
            </p>
            <p className="text-muted-foreground mt-1 text-sm">{t.hint}</p>
          </div>
        );
      })}
    </div>
  );
}

/* ───────────── Rows ───────────── */

function Row({
  row,
  workspaceId,
  readOnly,
  showProject,
  showKind,
  actions,
  moveLabel,
}: {
  row: LibraryRow;
  workspaceId: string;
  readOnly: boolean;
  showProject: boolean;
  showKind: boolean;
  actions: boolean;
  moveLabel: string;
}) {
  const Icon = iconOf(row);
  const href = hrefOf(row);
  const access = ACCESS[row.access];
  actions = actions && !row.noActions;
  const act = useItemActions(row, workspaceId, actions, moveLabel);
  const drag = useRowDrag(row, Icon);

  return (
    <TableRow ref={drag.setNodeRef} {...drag.pointer} className={cn("group", drag.isDragging && "opacity-40")}>
      <TableCell className="max-w-0 py-3 pl-4 sm:w-[38%]">
        <Link href={href} {...drag.handle} draggable={false} className="flex min-w-0 items-center gap-3">
          <span className="bg-muted grid size-9 shrink-0 place-items-center overflow-hidden rounded-md border">
            {row.thumbnailUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={row.thumbnailUrl}
                alt=""
                className="h-full w-full object-cover"
                loading="lazy"
              />
            ) : (
              <Icon className="text-muted-foreground size-4" />
            )}
          </span>
          <span className="min-w-0">
            <span className="text-foreground-strong block truncate font-semibold underline-offset-4 group-hover:underline">
              {row.title || "Untitled"}
            </span>
            {row.subtitle ? (
              <span className="text-muted-foreground block truncate text-xs">
                {row.subtitle}
              </span>
            ) : null}
          </span>
        </Link>
      </TableCell>
      {showKind ? (
        <TableCell className="text-muted-foreground hidden sm:table-cell">
          <span className="flex items-center gap-1.5">
            {row.kindIcon ? <row.kindIcon className="size-3.5 shrink-0" /> : null}
            {kindNameOf(row)}
          </span>
        </TableCell>
      ) : null}
      <TableCell>
        {row.roleLabel ? (
          <Pill icon={Users}>{row.roleLabel}</Pill>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                <Pill icon={access.icon} strong={row.access === "public"}>
                  {access.label}
                </Pill>
              </span>
            </TooltipTrigger>
            <TooltipContent>
              {row.publishedVia
                ? `Published via ${row.publishedVia}`
                : row.access === "shared"
                  ? `Shared with ${row.sharedCount} ${row.sharedCount === 1 ? "person" : "people"}`
                  : row.access === "link"
                    ? "Anyone with the link can open it"
                    : row.access === "public"
                      ? "Published to the web"
                      : "Only you and your workspace"}
            </TooltipContent>
          </Tooltip>
        )}
      </TableCell>
      {readOnly ? null : (
        <>
          {showProject ? (
            <TableCell className="text-muted-foreground hidden md:table-cell">
              {row.projectName ? (
                <span className="flex items-center gap-1.5">
                  <Folder className="size-3.5" />
                  <span className="max-w-40 truncate">{row.projectName}</span>
                </span>
              ) : (
                "—"
              )}
            </TableCell>
          ) : null}
          <TableCell className="hidden lg:table-cell">
            {row.owner ? (
              <span className="flex items-center gap-2">
                <span className="bg-muted text-muted-foreground grid size-6 place-items-center rounded-full border text-2xs font-semibold uppercase">
                  {initials(row.owner)}
                </span>
                <span className="max-w-36 truncate">{row.owner}</span>
              </span>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </TableCell>
          <TableCell className="text-muted-foreground hidden tabular-nums lg:table-cell">
            {row.sharedCount > 0
              ? `${row.sharedCount} ${row.sharedCount === 1 ? "person" : "people"}`
              : "—"}
          </TableCell>
        </>
      )}
      <TableCell className="text-muted-foreground tabular-nums">
        {formatDate(row.updatedAt)}
      </TableCell>
      <TableCell className="pr-4">
        <div className="flex items-center justify-end gap-0.5">
          <IconAction label="Open" href={href}>
            <ArrowUpRight className="size-3.5" />
          </IconAction>
          {actions ? (
            <>
              {row.kind !== "studio" ? (
                <IconAction label="Analytics" onClick={act.openAnalytics}>
                  <BarChart3 className="size-3.5" />
                </IconAction>
              ) : null}
              {row.kind !== "project" ? (
                <IconAction label={moveLabel} onClick={act.openMove}>
                  <FolderInput className="size-3.5" />
                </IconAction>
              ) : null}
              <IconAction label="Delete" onClick={act.openDelete} destructive>
                <Trash2 className="size-3.5" />
              </IconAction>
            </>
          ) : null}
        </div>
        {act.dialogs}
      </TableCell>
    </TableRow>
  );
}

/* ───────────── Item actions (shared by rows and cards) ───────────── */

function useItemActions(
  row: LibraryRow,
  workspaceId: string,
  actions: boolean,
  moveLabel: string,
) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [moving, setMoving] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const access = ACCESS[row.access];

  async function remove() {
    try {
      if (row.kind === "studio") {
        await studioApi.remove(row.id);
        void queryClient.invalidateQueries({ queryKey: studioKeys.list(workspaceId) });
        toast.success("Deleted.");
      } else {
        await deleteResource(row.kind, row.id);
        toast.success(`Deleted ${KIND_LABEL[row.kind]}.`);
      }
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't delete.");
    }
  }

  const dialogs = (
    <>
      <AnalyticsSheet
        target={
          analyticsOpen && row.kind !== "studio"
            ? {
                kind: row.kind,
                id: row.id,
                title: row.title,
                createdAt: row.createdAt,
                updatedAt: row.updatedAt,
                accessLabel: row.publishedVia
                  ? `Published via ${row.publishedVia}`
                  : access.label,
              }
            : null
        }
        onOpenChange={setAnalyticsOpen}
      />
      <ConfirmActionDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete “${row.title || "Untitled"}”?`}
        description={
          row.kind === "studio"
            ? "It will be deleted. Notes you've already added it to keep their copy."
            : DELETE_COPY[row.kind]
        }
        onConfirm={remove}
      />
      {row.kind !== "project" && actions ? (
        <MoveToProjectDialog
          open={moving}
          onOpenChange={setMoving}
          workspaceId={workspaceId}
          currentProjectId={row.projectId ?? null}
          currentFolderId={row.folderId ?? null}
          title={moveLabel}
          onMove={async (projectId, folderId) => {
            if (row.kind === "project") return;
            if (row.kind === "studio") {
              await moveStudioItemClientApi(row.id, projectId, folderId);
              void queryClient.invalidateQueries({ queryKey: studioKeys.list(workspaceId) });
            } else {
              await moveResource(row.kind, row.id, projectId, folderId);
              // The side menu's tree groups these lists by project and folder.
              void invalidateItemLists(queryClient);
            }
            toast.success(
              !projectId
                ? "Moved out of the project."
                : projectId === row.projectId
                  ? folderId
                    ? "Moved to folder."
                    : "Moved to the project's top level."
                  : "Moved to project.",
            );
            router.refresh();
          }}
        />
      ) : null}
    </>
  );
  return {
    openAnalytics: () => setAnalyticsOpen(true),
    openMove: () => setMoving(true),
    openDelete: () => setConfirmDelete(true),
    dialogs,
  };
}

/* ───────────── Grid cards ───────────── */

function Card({
  row,
  workspaceId,
  showKind,
  actions,
  moveLabel,
}: {
  row: LibraryRow;
  workspaceId: string;
  showKind: boolean;
  actions: boolean;
  moveLabel: string;
}) {
  const Icon = iconOf(row);
  const href = hrefOf(row);
  const access = ACCESS[row.access];
  actions = actions && !row.noActions;
  const act = useItemActions(row, workspaceId, actions, moveLabel);
  const drag = useRowDrag(row, Icon);

  return (
    <li
      ref={drag.setNodeRef}
      {...drag.pointer}
      className={cn(
        "group bg-card relative flex flex-col overflow-hidden rounded-xl border transition-shadow hover:shadow-md",
        drag.isDragging && "opacity-40",
      )}
    >
      <Link href={href} {...drag.handle} draggable={false} className="flex flex-1 flex-col">
        {/* The picture: a canvas (or a stack's canvas), a note's opening, or the kind. */}
        <span className="bg-muted/40 relative block aspect-[16/10] overflow-hidden border-b">
          {row.thumbnailUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={row.thumbnailUrl}
              alt=""
              loading="lazy"
              className="h-full w-full bg-white object-contain p-2"
            />
          ) : row.kind === "page" && row.subtitle ? (
            <span className="bg-background text-muted-foreground block h-full overflow-hidden px-4 pt-3.5 text-sm leading-relaxed [mask-image:linear-gradient(to_bottom,black_60%,transparent)]">
              {row.subtitle}
            </span>
          ) : (
            <span className="grid h-full place-items-center">
              <Icon className="text-muted-foreground/70 size-8" />
            </span>
          )}
        </span>
        <span className="flex flex-1 flex-col gap-2 px-4 pt-3 pb-3.5">
          <span className="text-foreground-strong line-clamp-2 font-semibold leading-snug underline-offset-4 group-hover:underline">
            {row.title || "Untitled"}
          </span>
          {row.kind !== "page" && row.subtitle ? (
            <span className="text-muted-foreground line-clamp-1 text-xs">
              {row.subtitle}
            </span>
          ) : null}
          <span className="mt-auto flex items-center justify-between gap-2 pt-1">
            {row.roleLabel ? (
              <Pill icon={Users}>{row.roleLabel}</Pill>
            ) : (
              <Pill icon={access.icon} strong={row.access === "public"}>
                {row.publishedVia ? "Published via project" : access.label}
              </Pill>
            )}
            <span className="text-muted-foreground truncate text-xs tabular-nums">
              {showKind ? `${kindNameOf(row)} · ` : null}
              {formatDate(row.updatedAt)}
            </span>
          </span>
        </span>
      </Link>
      {actions ? (
        <div className="absolute top-2 right-2 opacity-100 transition-opacity lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                aria-label={`Actions for ${row.title || "Untitled"}`}
                className="bg-background/95 size-8 shadow-sm"
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem asChild>
                <Link href={href}>
                  <ArrowUpRight className="size-4" />
                  Open
                </Link>
              </DropdownMenuItem>
              {row.kind !== "studio" ? (
                <DropdownMenuItem onSelect={act.openAnalytics}>
                  <BarChart3 className="size-4" />
                  Analytics
                </DropdownMenuItem>
              ) : null}
              {row.kind !== "project" ? (
                <DropdownMenuItem onSelect={act.openMove}>
                  <FolderInput className="size-4" />
                  {moveLabel}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                onSelect={act.openDelete}
                className="text-destructive focus:text-destructive"
              >
                <Trash2 className="size-4" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
      {act.dialogs}
    </li>
  );
}

/* ───────────── Folders (inside a project) ───────────── */

function folderSummary(f: LibraryFolder) {
  const parts = [
    f.folderCount ? `${f.folderCount} ${f.folderCount === 1 ? "folder" : "folders"}` : null,
    `${f.itemCount} ${f.itemCount === 1 ? "item" : "items"}`,
  ];
  return parts.filter(Boolean).join(" · ");
}

function FolderMenuButton({ folder, menu }: { folder: LibraryFolder; menu: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Actions for ${folder.name}`}
          className="text-muted-foreground hover:text-foreground-strong size-7"
          // The row opens on click; the menu must not.
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <MoreHorizontal className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48" onClick={(e) => e.stopPropagation()}>
        {menu}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FolderRow({
  folder,
  onOpen,
  menu,
  readOnly,
  showProject,
  showKind,
}: {
  folder: LibraryFolder;
  onOpen: (id: string) => void;
  menu?: ReactNode;
  readOnly: boolean;
  showProject: boolean;
  showKind: boolean;
}) {
  const { drag, drop, ref } = useFolderDnd(folder, "y");
  return (
    <TableRow
      ref={ref}
      {...drag.pointer}
      className={cn(
        "group cursor-pointer",
        drag.isDragging && "opacity-40",
        dropClasses(drop.zone, "y", true),
      )}
      onClick={() => onOpen(folder.id)}
    >
      <TableCell className="max-w-0 py-3 pl-4 sm:w-[38%]">
        <button
          type="button"
          {...drag.handle}
          // The row's click opens it; this keeps it reachable by keyboard.
          onClick={(e) => {
            e.stopPropagation();
            onOpen(folder.id);
          }}
          // Space picks it up to drag; the keyup that follows isn't a click.
          onKeyUp={(e) => isDragKeyUp(e) && e.preventDefault()}
          className="flex w-full min-w-0 items-center gap-3 text-left"
        >
          <span className="bg-muted grid size-9 shrink-0 place-items-center rounded-md border">
            <Folder className="text-foreground-strong size-4" />
          </span>
          <span className="min-w-0">
            <span className="text-foreground-strong block truncate font-semibold underline-offset-4 group-hover:underline">
              {folder.name}
            </span>
            <span className="text-muted-foreground block truncate text-xs">{folderSummary(folder)}</span>
          </span>
        </button>
      </TableCell>
      {showKind ? <TableCell className="text-muted-foreground hidden sm:table-cell">Folder</TableCell> : null}
      <TableCell className="text-muted-foreground">—</TableCell>
      {readOnly ? null : (
        <>
          {showProject ? <TableCell className="text-muted-foreground hidden md:table-cell">—</TableCell> : null}
          <TableCell className="text-muted-foreground hidden lg:table-cell">—</TableCell>
          <TableCell className="text-muted-foreground hidden lg:table-cell">—</TableCell>
        </>
      )}
      <TableCell className="text-muted-foreground tabular-nums">{formatDate(folder.updatedAt)}</TableCell>
      <TableCell className="pr-4">
        <div className="flex items-center justify-end gap-0.5">
          {menu ? <FolderMenuButton folder={folder} menu={menu} /> : null}
        </div>
      </TableCell>
    </TableRow>
  );
}

function FolderCard({
  folder,
  onOpen,
  menu,
}: {
  folder: LibraryFolder;
  onOpen: (id: string) => void;
  menu?: ReactNode;
}) {
  const { drag, drop, ref } = useFolderDnd(folder, "x");
  return (
    <li
      ref={ref}
      {...drag.pointer}
      className={cn(
        "group bg-card relative flex items-center rounded-xl border transition-shadow hover:shadow-md",
        drag.isDragging && "opacity-40",
        dropClasses(drop.zone, "x"),
      )}
    >
      <button
        type="button"
        {...drag.handle}
        onClick={() => onOpen(folder.id)}
        onKeyUp={(e) => isDragKeyUp(e) && e.preventDefault()}
        className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left"
      >
        <span className="bg-muted grid size-9 shrink-0 place-items-center rounded-md border">
          <Folder className="text-foreground-strong size-4" />
        </span>
        <span className="min-w-0">
          <span className="text-foreground-strong block truncate font-semibold underline-offset-4 group-hover:underline">
            {folder.name}
          </span>
          <span className="text-muted-foreground block truncate text-xs">{folderSummary(folder)}</span>
        </span>
      </button>
      {menu ? (
        <div className="pr-2">
          <FolderMenuButton folder={folder} menu={menu} />
        </div>
      ) : null}
    </li>
  );
}

/* ───────────── Table / grid toggle ───────────── */

type ListView = "table" | "grid";

/** The reader's choice for this list (by noun), remembered in this browser. */
function useListView(noun: string): [ListView, (v: ListView) => void] {
  const key = `octonote:list-view:${noun}`;
  const [view, setView] = useState<ListView>("table");
  useEffect(() => {
    try {
      if (localStorage.getItem(key) === "grid") setView("grid");
    } catch {
      // Storage blocked: stay on the table.
    }
  }, [key]);
  return [
    view,
    (v) => {
      setView(v);
      try {
        localStorage.setItem(key, v);
      } catch {
        // Not remembered; fine for this visit.
      }
    },
  ];
}

function ViewToggle({
  value,
  onChange,
}: {
  value: ListView;
  onChange: (v: ListView) => void;
}) {
  const options: [ListView, string, typeof List][] = [
    ["table", "Table view", List],
    ["grid", "Grid view", LayoutGrid],
  ];
  return (
    <div
      role="radiogroup"
      aria-label="View"
      className="bg-muted flex h-9 items-center gap-0.5 rounded-lg p-[3px]"
    >
      {options.map(([v, label, Icon]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          aria-label={label}
          title={label}
          onClick={() => onChange(v)}
          className={cn(
            "grid h-full w-8 place-items-center rounded-md transition-colors",
            value === v
              ? "bg-background text-foreground-strong shadow-sm"
              : "text-muted-foreground hover:text-foreground-strong",
          )}
        >
          <Icon className="size-4" />
        </button>
      ))}
    </div>
  );
}

function pageRows0Empty(rows: LibraryRow[], filter: Filter) {
  return !rows.some((r) => matches(r, filter));
}

function Pill({
  icon: Icon,
  strong,
  children,
}: {
  icon: typeof Lock;
  strong?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        strong
          ? "bg-foreground-strong text-background border-transparent"
          : "text-muted-foreground",
      )}
    >
      <Icon className="size-3" />
      {children}
    </span>
  );
}

function IconAction({
  label,
  href,
  onClick,
  destructive,
  children,
}: {
  label: string;
  href?: string;
  onClick?: () => void;
  destructive?: boolean;
  children: ReactNode;
}) {
  const className = cn(
    "text-muted-foreground size-7",
    destructive ? "hover:text-destructive" : "hover:text-foreground-strong",
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {href ? (
          <Button asChild variant="ghost" size="icon" className={className}>
            <Link href={href} aria-label={label}>
              {children}
            </Link>
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            className={className}
            onClick={onClick}
            aria-label={label}
          >
            {children}
          </Button>
        )}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return (
    (
      (parts[0]?.[0] ?? "") +
      (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")
    ).toUpperCase() || "?"
  );
}
