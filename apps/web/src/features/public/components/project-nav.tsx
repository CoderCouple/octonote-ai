"use client";

/**
 * Where a published item sits in its published project.
 *
 * Desktop: a dash rail on the left, styled like the right-hand contents
 * rail — one dash per item, the current one dark and longer, small gaps
 * between Notes / Canvases / Stacks. Hover → the list, grouped, with the
 * current item highlighted. Phones: a compact "Project · 3/12 ▾" line that
 * opens the same list as a bottom sheet with Previous / Next.
 *
 * Folders: the list ends with the project's folders as a tree that opens
 * and closes, the current item's folders open to start with; the dashes
 * follow reading order (each level's items, then its folders).
 *
 * Only shown when the reader arrived through the published project; a
 * note published on its own never reveals the (possibly private) project.
 */
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderKanban,
  FolderOpen,
  LayoutGrid,
  Presentation,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { cn } from "@/lib/utils";
import {
  countUnder,
  foldersAbove,
  projectOutline,
  readingOrder,
  type OutlineLevel,
} from "../lib/project-outline";
import type { PublicFolder, PublicKind } from "../types";

interface ContextItem {
  kind: PublicKind;
  id: string;
  title: string;
  /** Its folder in the project; null (or missing) at the top level. */
  folderId?: string | null;
}

export interface ProjectContext {
  slug: string;
  name: string;
  items: ContextItem[];
  /** The project's folders (names and order only), from the published project. */
  folders?: PublicFolder[];
  current: { kind: PublicKind; id: string };
}

const GROUPS: { kind: PublicKind; label: string; icon: typeof FileText }[] = [
  { kind: "page", label: "Notes", icon: FileText },
  { kind: "canvas", label: "Canvases", icon: LayoutGrid },
  { kind: "stack", label: "Stacks", icon: FolderKanban },
  { kind: "deck", label: "Decks", icon: Presentation },
];
const ICON = Object.fromEntries(GROUPS.map((g) => [g.kind, g.icon])) as Partial<
  Record<PublicKind, typeof FileText>
>;

const hrefOf = (nb: ProjectContext, item: { kind: PublicKind; id: string }) =>
  `/pub/${nb.slug}/${item.kind}/${item.id}`;
const isCurrent = (
  nb: ProjectContext,
  item: { kind: PublicKind; id: string },
) => item.kind === nb.current.kind && item.id === nb.current.id;

function useOutline(nb: ProjectContext) {
  return useMemo(() => projectOutline(nb.items, nb.folders ?? []), [nb.items, nb.folders]);
}

/**
 * Items in reading order: at each level notes, canvases, stacks and decks,
 * then each folder's (depth first) — the order a deck of the project uses.
 */
function ordered(nb: ProjectContext) {
  return readingOrder(projectOutline(nb.items, nb.folders ?? []));
}

export function projectPosition(nb: ProjectContext) {
  const list = ordered(nb);
  const index = list.findIndex((i) => isCurrent(nb, i));
  return {
    index,
    total: list.length,
    prev: index > 0 ? list[index - 1] : undefined,
    next: index >= 0 && index < list.length - 1 ? list[index + 1] : undefined,
  };
}

/** Which folders are open: the current item's folder and those above it to start with. */
function useOpenFolders(nb: ProjectContext) {
  const trail = useMemo(() => {
    const item = nb.items.find((i) => isCurrent(nb, i));
    return foldersAbove(nb.folders ?? [], item);
  }, [nb]);
  const [open, setOpen] = useState<Set<string>>(() => new Set(trail));
  // Moving to another item opens its folders too (without closing others).
  useEffect(() => {
    setOpen((prev) => (trail.every((id) => prev.has(id)) ? prev : new Set([...prev, ...trail])));
  }, [trail]);
  const toggle = useCallback(
    (id: string) =>
      setOpen((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );
  return { open, toggle };
}

function ItemLink({
  nb,
  item,
  depth,
  onPick,
  large,
}: {
  nb: ProjectContext;
  item: ContextItem;
  depth: number;
  onPick?: () => void;
  large?: boolean;
}) {
  const on = isCurrent(nb, item);
  const Icon = ICON[item.kind] ?? FileText;
  return (
    <Link
      href={hrefOf(nb, item)}
      onClick={onPick}
      aria-current={on ? "page" : undefined}
      style={depth ? { paddingLeft: `${(large ? 20 : 14) + depth * 14}px` } : undefined}
      className={cn(
        "flex items-center gap-2.5 px-3.5 transition-colors",
        large ? "min-h-12 text-base" : "py-1.5 text-sm",
        on
          ? "bg-accent text-foreground-strong font-semibold"
          : "text-muted-foreground hover:text-foreground-strong hover:bg-accent/60",
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span className="truncate">{item.title || "Untitled"}</span>
    </Link>
  );
}

/** A folder: a row that opens and closes, then (open) its items and sub-folders, indented. */
function FolderBranch({
  nb,
  level,
  open,
  onToggle,
  onPick,
  large,
}: {
  nb: ProjectContext;
  level: OutlineLevel<ContextItem>;
  open: Set<string>;
  onToggle: (id: string) => void;
  onPick?: () => void;
  large?: boolean;
}) {
  const folder = level.folder!;
  const isOpen = open.has(folder.id);
  const Icon = isOpen ? FolderOpen : Folder;
  const count = countUnder(level);
  const indent = level.depth - 1;
  return (
    <div role="group" aria-label={folder.name}>
      <button
        type="button"
        onClick={() => onToggle(folder.id)}
        aria-expanded={isOpen}
        style={indent ? { paddingLeft: `${(large ? 20 : 14) + indent * 14}px` } : undefined}
        className={cn(
          "text-foreground hover:bg-accent/60 hover:text-foreground-strong flex w-full items-center gap-2 text-left font-medium transition-colors",
          large ? "min-h-12 px-5 text-base" : "px-3.5 py-1.5 text-sm",
        )}
      >
        <ChevronRight
          aria-hidden
          className={cn("text-muted-foreground -ml-1 size-3.5 shrink-0 transition-transform", isOpen && "rotate-90")}
        />
        <Icon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{folder.name}</span>
        <span className="text-muted-foreground text-xs tabular-nums">{count || ""}</span>
      </button>
      {isOpen ? (
        <>
          {level.items.map((item) => (
            <ItemLink
              key={`${item.kind}:${item.id}`}
              nb={nb}
              item={item}
              depth={level.depth}
              onPick={onPick}
              large={large}
            />
          ))}
          {level.children.map((c) => (
            <FolderBranch
              key={c.folder!.id}
              nb={nb}
              level={c}
              open={open}
              onToggle={onToggle}
              onPick={onPick}
              large={large}
            />
          ))}
          {level.items.length === 0 && level.children.length === 0 ? (
            <p
              style={{ paddingLeft: `${(large ? 20 : 14) + level.depth * 14 + 22}px` }}
              className="text-muted-foreground/80 py-1.5 text-xs"
            >
              Empty
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** The project's top level grouped by kind (as before folders), then its folders as a tree. */
function GroupedList({
  nb,
  open,
  onToggle,
  onPick,
  large,
}: {
  nb: ProjectContext;
  open: Set<string>;
  onToggle: (id: string) => void;
  onPick?: () => void;
  large?: boolean;
}) {
  const outline = useOutline(nb);
  return (
    <>
      {GROUPS.map(({ kind, label }) => {
        const items = outline.items.filter((i) => i.kind === kind);
        if (items.length === 0) return null;
        return (
          <div key={kind}>
            <p className="text-muted-foreground/80 px-3.5 pt-3 pb-1 text-2xs font-semibold tracking-[0.08em] uppercase">
              {label}
            </p>
            {items.map((item) => (
              <ItemLink
                key={`${item.kind}:${item.id}`}
                nb={nb}
                item={item}
                depth={0}
                onPick={onPick}
                large={large}
              />
            ))}
          </div>
        );
      })}
      {outline.children.length ? (
        <div>
          <p className="text-muted-foreground/80 px-3.5 pt-3 pb-1 text-2xs font-semibold tracking-[0.08em] uppercase">
            Folders
          </p>
          {outline.children.map((c) => (
            <FolderBranch
              key={c.folder!.id}
              nb={nb}
              level={c}
              open={open}
              onToggle={onToggle}
              onPick={onPick}
              large={large}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}

/** One dash per item in reading order, a small gap where the kind or folder changes, folders nudged in by depth. */
function dashes(outline: OutlineLevel<ContextItem>) {
  const out: { item: ContextItem; depth: number; gap: boolean }[] = [];
  let prevGroup: string | null = null;
  const walk = (level: OutlineLevel<ContextItem>) => {
    for (const item of level.items) {
      const group = level.folder ? `f:${level.folder.id}` : `k:${item.kind}`;
      out.push({ item, depth: level.depth, gap: prevGroup !== null && group !== prevGroup });
      prevGroup = group;
    }
    level.children.forEach(walk);
  };
  walk(outline);
  return out;
}

/** Desktop: dashes → hover card. */
export function ProjectRail({ nb }: { nb: ProjectContext }) {
  const [open, setOpen] = useState(false);
  const folders = useOpenFolders(nb);
  const outline = useOutline(nb);
  const { index, total } = projectPosition(nb);
  return (
    <nav
      aria-label={`In the project ${nb.name}`}
      className="relative w-fit"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setOpen(false);
      }}
    >
      <ul className="flex flex-col items-start gap-2 py-2 pl-1">
        {dashes(outline).map(({ item, depth, gap }) => (
            <li
              key={`${item.kind}:${item.id}`}
              className={cn(gap && "mt-2")}
              style={depth ? { marginLeft: `${Math.min(depth, 4) * 3}px` } : undefined}
            >
              <Link
                href={hrefOf(nb, item)}
                aria-label={item.title || "Untitled"}
                className={cn(
                  "block rounded-full transition-all",
                  isCurrent(nb, item)
                    ? "bg-foreground h-1 w-9"
                    : "bg-muted-foreground/50 hover:bg-muted-foreground h-[3px] w-5",
                )}
              />
            </li>
        ))}
      </ul>
      {open ? (
        <div className="bg-background/95 absolute top-0 left-0 z-30 w-72 overflow-hidden rounded-xl border py-1.5 shadow-lg backdrop-blur">
          <Link
            href={`/pub/${nb.slug}`}
            className="hover:bg-accent/60 flex flex-col gap-0.5 border-b px-3.5 pt-2 pb-2.5"
          >
            <span className="text-muted-foreground text-2xs font-semibold tracking-[0.08em] uppercase">
              Project{index >= 0 ? ` · ${index + 1} of ${total}` : ""}
            </span>
            <span className="text-foreground-strong truncate text-sm font-bold">
              {nb.name}
            </span>
          </Link>
          <div className="max-h-[60vh] overflow-auto">
            <GroupedList nb={nb} open={folders.open} onToggle={folders.toggle} />
          </div>
        </div>
      ) : null}
    </nav>
  );
}

/** Phones: the compact line above the title, opening a bottom sheet. */
export function ProjectLine({ nb }: { nb: ProjectContext }) {
  const [open, setOpen] = useState(false);
  const folders = useOpenFolders(nb);
  const { index, total, prev, next } = projectPosition(nb);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`${nb.name}, item ${index + 1} of ${total} — show the project`}
        className="text-muted-foreground hover:text-foreground-strong -ml-0.5 inline-flex h-8 items-center gap-1.5 self-start text-xs font-semibold"
      >
        <BookOpen className="size-3.5" />
        <span className="max-w-[60vw] truncate">{nb.name}</span>
        {index >= 0 ? (
          <span className="tabular-nums">
            · {index + 1}/{total}
          </span>
        ) : null}
        <ChevronDown className="size-3.5" />
      </button>
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent className="max-h-[85svh]">
          <DrawerHeader className="border-b px-5 pb-3 text-left">
            <span className="text-muted-foreground text-2xs font-semibold tracking-[0.08em] uppercase">
              Project{index >= 0 ? ` · ${index + 1} of ${total}` : ""}
            </span>
            <DrawerTitle asChild>
              <Link
                href={`/pub/${nb.slug}`}
                className="text-foreground-strong text-xl font-bold"
              >
                {nb.name} →
              </Link>
            </DrawerTitle>
          </DrawerHeader>
          <div className="flex-1 overflow-auto [&_a]:px-5 [&_p]:px-5">
            <GroupedList
              nb={nb}
              open={folders.open}
              onToggle={folders.toggle}
              large
              onPick={() => setOpen(false)}
            />
          </div>
          <div className="flex gap-2 border-t px-4 pt-3 pb-6">
            {prev ? (
              <Link
                href={hrefOf(nb, prev)}
                className="flex h-12 flex-1 items-center justify-center rounded-xl border text-sm font-semibold"
              >
                ← Previous
              </Link>
            ) : (
              <span className="flex-1" />
            )}
            {next ? (
              <Link
                href={hrefOf(nb, next)}
                className="bg-foreground-strong text-background flex h-12 flex-1 items-center justify-center rounded-xl text-sm font-semibold"
              >
                Next →
              </Link>
            ) : (
              <span className="flex-1" />
            )}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
