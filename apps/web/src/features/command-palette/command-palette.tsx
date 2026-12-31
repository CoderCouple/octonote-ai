"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Columns2,
  FileText,
  Folder,
  History,
  LayoutGrid,
  type LucideIcon,
  Moon,
  Plus,
  Presentation,
  Search,
  SquareSplitHorizontal,
  SquareTerminal,
  Sun,
} from "lucide-react";
import { useTheme } from "next-themes";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { handlePlanLimit } from "@/features/billing";
import { listCanvasesClientApi } from "@/features/canvas/api/canvases-client-api";
import { canvasKeys } from "@/features/canvas/constants";
import { listDecksClientApi } from "@/features/decks/api/decks-client-api";
import { invalidateItemLists, useWorkspaceFolders } from "@/features/folders/hooks/use-folder-tree";
import { useIdeMounted, useIdeStore, type IdeKind } from "@/features/ide/ide-store";
import { createResource } from "@/features/library/operations";
import { listNotesClientApi } from "@/features/notes/api/notes-client-api";
import { noteKeys } from "@/features/notes/constants";
import { listProjectsClientApi } from "@/features/projects/api/projects-client-api";
import { projectKeys } from "@/features/projects/constants";
import { RESOURCE_PATH } from "@/features/sharing";
import { listStacksClientApi } from "@/features/stacks/api/stacks-client-api";
import { stackKeys } from "@/features/stacks/constants";
import { cn } from "@/lib/utils";

import { buildPaletteItems, type PaletteItem } from "./lib/items";
import { fuzzyScore, rankItems } from "./lib/ranking";
import { entryFromPath, readRecent, rememberRecent, type PaletteKind, type RecentEntry } from "./lib/recent";
import { isPaletteShortcut } from "./lib/shortcut";
import { usePaletteStore } from "./palette-store";

const KIND_ICON: Record<PaletteKind, LucideIcon> = {
  page: FileText,
  canvas: LayoutGrid,
  stack: Columns2,
  deck: Presentation,
  project: Folder,
};

const KIND_NAME: Record<PaletteKind, string> = {
  page: "Note",
  canvas: "Canvas",
  stack: "Stack",
  deck: "Deck",
  project: "Project",
};

interface Command {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Extra words it's found by ("dark" finds Toggle dark mode, "light" too). */
  keywords?: string;
  run(): void | Promise<void>;
}

type Row = { type: "item"; item: PaletteItem } | { type: "command"; command: Command };

const isIdeKind = (kind: PaletteKind): kind is IdeKind => kind !== "project";

/**
 * ⌘K / Ctrl+K anywhere in the signed-in app: find a note, canvas, stack, deck
 * or project by its title, or run a command. Enter opens; ⌘Enter opens beside
 * the current tab when the IDE is showing. Built on the Dialog (no cmdk): the
 * field is a combobox driving a listbox via aria-activedescendant.
 */
export function CommandPalette({ workspaceId }: { workspaceId: string }) {
  const open = usePaletteStore((s) => s.open);
  const setOpen = usePaletteStore((s) => s.setOpen);
  const router = useRouter();
  const queryClient = useQueryClient();
  const pathname = usePathname();
  const ideMounted = useIdeMounted();
  const { resolvedTheme, setTheme } = useTheme();

  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<RecentEntry[]>([]);

  const baseId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  // ⌘K / Ctrl+K, in the capture phase so editors that bind it too don't swallow it.
  // Except inside an octodraw canvas, whose own ⌘K opens its Insert palette.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isPaletteShortcut(e)) {
        e.preventDefault();
        e.stopPropagation();
        const store = usePaletteStore.getState();
        store.setOpen(!store.open);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => setRecent(readRecent(workspaceId)), [workspaceId]);
  const remember = useCallback(
    (entry: RecentEntry) => setRecent(rememberRecent(workspaceId, entry)),
    [workspaceId],
  );

  // Whatever gets opened counts as recent, however it was opened: a page visit or an IDE tab.
  useEffect(() => {
    const entry = entryFromPath(pathname);
    if (entry) remember(entry);
  }, [pathname, remember]);
  useEffect(
    () =>
      useIdeStore.subscribe((s, prev) => {
        const tab = s.groups[s.focused]?.active ?? null;
        if (!tab || tab === (prev.groups[prev.focused]?.active ?? null)) return;
        const item = s.groups[s.focused]?.tabs.find((t) => t.id === tab);
        if (item) remember({ kind: item.kind, id: item.id });
      }),
    [remember],
  );

  // The same lists (and cache keys) as the side menu; nothing loads until the palette opens.
  const projects = useQuery({ queryKey: projectKeys.list(workspaceId), queryFn: () => listProjectsClientApi(workspaceId), enabled: open });
  const folders = useWorkspaceFolders(workspaceId, open);
  const notes = useQuery({ queryKey: noteKeys.list(workspaceId), queryFn: () => listNotesClientApi(workspaceId), enabled: open });
  const canvases = useQuery({ queryKey: canvasKeys.list(workspaceId), queryFn: () => listCanvasesClientApi(workspaceId), enabled: open });
  const stacks = useQuery({ queryKey: stackKeys.list(workspaceId), queryFn: () => listStacksClientApi(workspaceId), enabled: open });
  const decks = useQuery({ queryKey: ["decks", "list", workspaceId], queryFn: () => listDecksClientApi(workspaceId), enabled: open });
  const loading = open && (projects.isPending || notes.isPending || canvases.isPending || stacks.isPending || decks.isPending);
  // A list that failed (offline, 5xx) says so with Retry, rather than looking like an empty workspace.
  const failed = [projects, folders, notes, canvases, stacks, decks].filter((q) => q.isError);
  const retry = () => failed.forEach((q) => void q.refetch());

  const items = useMemo(
    () =>
      buildPaletteItems({
        projects: projects.data ?? [],
        folders: folders.data ?? [],
        notes: notes.data ?? [],
        canvases: canvases.data ?? [],
        stacks: stacks.data ?? [],
        decks: decks.data ?? [],
      }),
    [projects.data, folders.data, notes.data, canvases.data, stacks.data, decks.data],
  );

  const close = useCallback(() => setOpen(false), [setOpen]);

  const openItem = useCallback(
    (item: PaletteItem, side: boolean) => {
      close();
      remember({ kind: item.kind, id: item.id });
      if (ideMounted && isIdeKind(item.kind)) {
        useIdeStore.getState().openItem({ kind: item.kind, id: item.id, title: item.title }, { side });
      } else {
        router.push(RESOURCE_PATH[item.kind](item.id));
      }
    },
    [close, ideMounted, remember, router],
  );

  const create = useCallback(
    async (kind: "page" | "canvas" | "stack") => {
      close();
      try {
        const href = await createResource(kind, workspaceId);
        // The IDE doesn't navigate, so nothing else would reload the side menu (its file tree) or our search.
        void invalidateItemLists(queryClient);
        const entry = entryFromPath(href);
        const title = kind === "page" ? "Untitled" : kind === "canvas" ? "Untitled canvas" : "Untitled stack";
        if (ideMounted && entry && isIdeKind(entry.kind)) {
          useIdeStore.getState().openItem({ kind: entry.kind, id: entry.id, title });
        } else {
          router.push(href);
        }
      } catch (err) {
        // Free limit reached → the upgrade dialog instead of an error.
        if (!handlePlanLimit(err)) toast.error(err instanceof Error ? err.message : "Couldn't create it.");
      }
    },
    [close, ideMounted, queryClient, router, workspaceId],
  );

  const commands = useMemo<Command[]>(() => {
    const list: Command[] = [
      { id: "new-note", label: "New note", icon: Plus, keywords: "create page document", run: () => create("page") },
      { id: "new-canvas", label: "New canvas", icon: Plus, keywords: "create diagram board", run: () => create("canvas") },
      { id: "new-stack", label: "New stack", icon: Plus, keywords: "create split note canvas", run: () => create("stack") },
    ];
    // The IDE's own commands only make sense while it's showing.
    if (ideMounted) {
      list.push(
        {
          id: "terminal",
          label: "Open the terminal",
          icon: SquareTerminal,
          keywords: "shell claude codex console",
          run: () => {
            close();
            const ide = useIdeStore.getState();
            if (!ide.terminalOpen) ide.toggleTerminal();
          },
        },
        {
          id: "history",
          label: "Show history",
          icon: History,
          keywords: "versions restore changes",
          run: () => {
            close();
            const ide = useIdeStore.getState();
            if (!ide.historyOpen) ide.toggleHistory();
          },
        },
        {
          id: "side",
          label: "Open side by side",
          icon: SquareSplitHorizontal,
          keywords: "split group beside",
          run: () => {
            close();
            const ide = useIdeStore.getState();
            const group = ide.groups[ide.focused];
            const tab = group?.tabs.find((t) => t.id === group.active);
            // An item is open in one group at most, so moving the only tab of the only group changes nothing.
            if (!tab) toast.message("Open something first, then open it side by side.");
            else if (ide.groups.length === 1 && group!.tabs.length === 1)
              toast.message("Open another item to see two side by side (⌘↵ on an item here opens it beside this one).");
            else ide.openItem(tab, { side: true });
          },
        },
      );
    }
    const dark = resolvedTheme === "dark";
    list.push({
      id: "theme",
      label: "Toggle dark mode",
      icon: dark ? Sun : Moon,
      keywords: "theme light appearance",
      run: () => {
        close();
        setTheme(dark ? "light" : "dark");
      },
    });
    return list;
  }, [close, create, ideMounted, resolvedTheme, setTheme]);

  const recentRank = useMemo(() => {
    const rank = new Map(recent.map((e, i) => [`${e.kind}:${e.id}`, i]));
    return (item: PaletteItem) => rank.get(`${item.kind}:${item.id}`) ?? -1;
  }, [recent]);

  const { itemRows, commandRows } = useMemo(() => {
    const found = rankItems(items, query, recentRank, 50);
    const cmds = query.trim()
      ? commands
          .map((c) => ({ c, s: Math.max(fuzzyScore(query, c.label) ?? -Infinity, (fuzzyScore(query, c.keywords ?? "") ?? -Infinity) - 300) }))
          .filter((x) => x.s > -Infinity)
          .sort((a, b) => b.s - a.s)
          .map((x) => x.c)
      : commands;
    return {
      itemRows: found.map((item): Row => ({ type: "item", item })),
      commandRows: cmds.map((command): Row => ({ type: "command", command })),
    };
  }, [items, query, recentRank, commands]);
  const rows = useMemo(() => [...itemRows, ...commandRows], [itemRows, commandRows]);

  // A new search starts at the top; opening starts afresh.
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
    }
  }, [open]);
  const current = Math.min(active, Math.max(rows.length - 1, 0));
  const optionId = useCallback((i: number) => `${baseId}-opt-${i}`, [baseId]);

  // Keep the highlighted row in view as the arrows move it.
  useEffect(() => {
    if (open) document.getElementById(optionId(current))?.scrollIntoView({ block: "nearest" });
  }, [current, open, optionId]);

  const choose = (row: Row | undefined, side: boolean) => {
    if (!row) return;
    if (row.type === "item") openItem(row.item, side);
    else void row.command.run();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive(rows.length ? (current + 1) % rows.length : 0);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive(rows.length ? (current - 1 + rows.length) % rows.length : 0);
    } else if (e.key === "Home" && rows.length) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End" && rows.length) {
      e.preventDefault();
      setActive(rows.length - 1);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      choose(rows[current], ideMounted && (e.metaKey || e.ctrlKey));
    }
  };

  const listboxId = `${baseId}-list`;
  const empty = query.trim() ? "Nothing matches." : "Type to search notes, canvases, stacks, decks and projects.";

  const renderRow = (row: Row, index: number) => {
    const selected = index === current;
    const Icon = row.type === "item" ? KIND_ICON[row.item.kind] : row.command.icon;
    const title = row.type === "item" ? row.item.title || "Untitled" : row.command.label;
    return (
      <div
        key={row.type === "item" ? `${row.item.kind}:${row.item.id}` : `cmd:${row.command.id}`}
        id={optionId(index)}
        role="option"
        aria-selected={selected}
        onMouseMove={() => active !== index && setActive(index)}
        // Keep focus in the field.
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => choose(row, ideMounted && (e.metaKey || e.ctrlKey))}
        className={cn(
          "flex h-10 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm",
          selected ? "bg-muted text-foreground-strong" : "text-foreground",
        )}
      >
        <Icon className="text-muted-foreground size-4 shrink-0" strokeWidth={1.8} aria-hidden />
        <span className="min-w-0 truncate">{title}</span>
        {row.type === "item" ? (
          <>
            <span className="sr-only">, {KIND_NAME[row.item.kind]}</span>
            {row.item.path ? (
              <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
                <span className="sr-only">in </span>
                {row.item.path}
              </span>
            ) : (
              <span className="flex-1" />
            )}
            <span className="text-muted-foreground hidden shrink-0 text-xs sm:inline" aria-hidden>
              {KIND_NAME[row.item.kind]}
            </span>
          </>
        ) : null}
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        // Centred, a little above the middle, so the list grows downwards; no corner ×: Esc closes.
        className="bg-popover text-popover-foreground top-[12vh] max-h-[min(560px,80vh)] w-[calc(100%-2rem)] max-w-xl translate-y-0 gap-0 overflow-hidden rounded-xl p-0 [&>button:last-child]:hidden"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <DialogTitle className="sr-only">Search and commands</DialogTitle>
        <DialogDescription className="sr-only">
          Type to find an item or a command. Use the arrow keys to move, Enter to open
          {ideMounted ? ", Command Enter to open side by side" : ""}, Escape to close.
        </DialogDescription>
        <div className="border-border flex items-center gap-3 border-b px-4">
          <Search className="text-muted-foreground size-4 shrink-0" strokeWidth={1.8} aria-hidden />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={rows.length ? optionId(current) : undefined}
            aria-label="Search items and commands"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search or run a command…"
            autoComplete="off"
            spellCheck={false}
            className="placeholder:text-muted-foreground h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none"
          />
          <DialogPrimitive.Close className="text-muted-foreground hover:text-foreground border-border rounded-md border px-1.5 py-0.5 text-[11px]">
            Esc
          </DialogPrimitive.Close>
        </div>
        <div id={listboxId} role="listbox" aria-label="Results" className="min-h-0 overflow-y-auto p-2">
          <Section id={`${baseId}-items`} label={query.trim() ? "Open items" : "Recent"} hidden={!itemRows.length && !query.trim() && !loading && !failed.length}>
            {itemRows.map((row, i) => renderRow(row, i))}
            {failed.length ? (
              <p className="text-muted-foreground flex items-center gap-2 px-3 py-2 text-sm" role="presentation">
                Couldn&apos;t load your items.
                <button
                  type="button"
                  // Keep focus in the field.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={retry}
                  className="text-foreground hover:text-foreground-strong underline underline-offset-2"
                >
                  Retry
                </button>
              </p>
            ) : !itemRows.length ? (
              <p className="text-muted-foreground px-3 py-2 text-sm" role="presentation">
                {loading ? "Loading…" : empty}
              </p>
            ) : null}
          </Section>
          {!itemRows.length && !query.trim() && !loading && !failed.length ? (
            <p className="text-muted-foreground px-3 pt-1 pb-2 text-sm" role="presentation">
              {empty}
            </p>
          ) : null}
          <Section id={`${baseId}-commands`} label="Commands" hidden={!commandRows.length}>
            {commandRows.map((row, i) => renderRow(row, itemRows.length + i))}
          </Section>
        </div>
        <div className="border-border text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-4 py-2 text-[11px]" aria-hidden>
          <span>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> move
          </span>
          <span>
            <Kbd>↵</Kbd> open
          </span>
          {ideMounted ? (
            <span>
              <Kbd>⌘↵</Kbd> open side by side
            </span>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Section({ id, label, hidden, children }: { id: string; label: string; hidden?: boolean; children: React.ReactNode }) {
  if (hidden) return null;
  return (
    <div role="group" aria-labelledby={id} className="pb-1">
      <div id={id} role="presentation" className="text-muted-foreground px-3 pt-2 pb-1 text-xs font-medium">
        {label}
      </div>
      {children}
    </div>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="bg-muted mr-1 rounded px-1 py-px font-sans text-[10px]">{children}</kbd>;
}
