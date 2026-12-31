"use client";

/**
 * The IDE view: soft tabs over one or two editor groups side by side, the
 * app's own sidebar as the file tree. Not VS Code on purpose: white pages,
 * hairline borders, rounded tabs, no activity or status bar.
 *
 * Three slots, filled by `IdeWorkbench` (ide-workbench.tsx): `terminal`
 * (TerminalPanel, slides up at the bottom and stays mounted while closed, so
 * a running session survives hiding it), `history` (HistoryDrawer, passed
 * only while open) and `agentCard` (AgentChangesCard). Left empty, each
 * shows a short placeholder.
 */
import type { CommentAuthor } from "@octonote/octodraw";
import { useQueryClient } from "@tanstack/react-query";
import {
  Columns2,
  FileText,
  LayoutGrid,
  type LucideIcon,
  Plus,
  Presentation,
  X,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { handlePlanLimit } from "@/features/billing";
import { HistoryButton } from "@/features/history/components/history-button";
import { invalidateItemLists } from "@/features/folders/hooks/use-folder-tree";
import { createResource } from "@/features/library/operations";
import { ShareDialog } from "@/features/sharing";
import { cn } from "@/lib/utils";
import {
  kindOfId,
  selectFocusedItem,
  useIdeStore,
  type IdeItem,
  type IdeKind,
} from "./ide-store";
import { ItemView, useIdeItemQuery } from "./item-view";
import { TopBarPortal } from "./top-bar";

export const KIND_ICON: Record<IdeKind, LucideIcon> = {
  page: FileText,
  canvas: LayoutGrid,
  stack: Columns2,
  deck: Presentation,
};

const KIND_UNTITLED: Record<IdeKind, string> = {
  page: "Untitled note",
  canvas: "Untitled canvas",
  stack: "Untitled stack",
  deck: "Untitled deck",
};

interface IdeShellProps {
  workspaceId: string;
  /** The signed-in person (canvas comment author). */
  user: CommentAuthor | null;
  terminal?: React.ReactNode;
  history?: React.ReactNode;
  agentCard?: React.ReactNode;
}

export function IdeShell({
  workspaceId,
  user,
  terminal,
  history,
  agentCard,
}: IdeShellProps) {
  const groups = useIdeStore((s) => s.groups);
  const split = useIdeStore((s) => s.split);
  const terminalOpen = useIdeStore((s) => s.terminalOpen);
  const historyOpen = useIdeStore((s) => s.historyOpen);
  const focusedIndex = useIdeStore((s) => s.focused);
  const ready = useIdeStore((s) => s.workspaceId === workspaceId);
  const focusedItem = useIdeStore(selectFocusedItem);
  const areaRef = useRef<HTMLDivElement>(null);

  // Load this workspace's tabs, then whatever ?open= asks for (a reload restores the focused tab).
  useEffect(() => {
    const store = useIdeStore.getState();
    store.hydrate(workspaceId);
    store.setMounted(true);
    const open = new URLSearchParams(window.location.search).get("open");
    const kind = open ? kindOfId(open) : null;
    if (open && kind) store.openItem({ kind, id: open, title: "" });
    return () => useIdeStore.getState().setMounted(false);
  }, [workspaceId]);

  // Keep ?open= on the focused tab, without a navigation.
  const focusedId = focusedItem?.id ?? null;
  useEffect(() => {
    if (!ready) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("open") === focusedId) return;
    if (focusedId) url.searchParams.set("open", focusedId);
    else url.searchParams.delete("open");
    window.history.replaceState(window.history.state, "", url);
  }, [focusedId, ready]);

  if (!ready) return null;
  const two = groups.length === 2;

  return (
    <div className="relative flex h-full min-h-0">
      {/* The IDE has no bars of its own: tabs, side-by-side, History and Share
          live in the app's top bar (features/ide/top-bar.tsx). */}
      <TopBarPortal slot="tabs">
        {groups.map((g, i) => (
          <Fragment key={g.id}>
            {i === 1 ? <span aria-hidden className="bg-border mx-1 h-5 w-px shrink-0" /> : null}
            <TabStrip index={i} focused={focusedIndex === i} two={two} workspaceId={workspaceId} panelId={`ide-panel-${g.id}`} />
          </Fragment>
        ))}
      </TopBarPortal>
      <TopBarPortal slot="actions">
        <GroupActions />
      </TopBarPortal>
      <div className="flex min-w-0 flex-1 flex-col">
        <div ref={areaRef} className="flex min-h-0 flex-1 max-md:flex-col">
          {/* Keyed by the group's id, so the second group moving left keeps its editor. */}
          {groups.map((g, i) => (
            <EditorGroupFrag
              key={g.id}
              index={i}
              two={two}
              grow={two ? (i === 0 ? split : 1 - split) : 1}
              workspaceId={workspaceId}
              user={user}
              areaRef={areaRef}
            />
          ))}
        </div>
        {/* Terminal slot: slides up from the bottom; stays mounted while closed.
            A filled slot (TerminalPanel) sizes, rounds and hides itself. */}
        {terminal !== undefined ? (
          terminal
        ) : (
          <div
            className={cn(
              "grid shrink-0 transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none",
              terminalOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
            )}
            inert={!terminalOpen}
            aria-hidden={!terminalOpen}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="bg-background m-3 h-[min(40svh,22rem)] overflow-hidden rounded-xl border shadow-md">
                <SlotPlaceholder text="No terminal is connected here yet." />
              </div>
            </div>
          </div>
        )}
      </div>
      {/* Filled History and agent-card slots float over the IDE area (never the
          chat panel beside it), in a layer that is also their size container
          (`@container/ide`), so they place themselves by the IDE's width, not
          the window's. The layer only takes clicks on its children. */}
      {history || agentCard ? (
        <div className="pointer-events-none absolute inset-0 z-40 overflow-hidden @container/ide [&>*]:pointer-events-auto">
          {history || null}
          {agentCard ?? null}
        </div>
      ) : null}
      {/* History slot placeholder: a column on the right while nothing fills it. */}
      {history !== undefined ? null : (
        <div
          className={cn(
            "grid shrink-0 transition-[grid-template-columns] duration-200 ease-out motion-reduce:transition-none",
            historyOpen ? "grid-cols-[min(22.5rem,85vw)]" : "grid-cols-[0fr]",
          )}
          inert={!historyOpen}
          aria-hidden={!historyOpen}
        >
          <aside
            aria-label="History"
            className="bg-background min-w-0 overflow-hidden border-l"
          >
            <SlotPlaceholder text="Versions show here." />
          </aside>
        </div>
      )}
    </div>
  );
}

function SlotPlaceholder({ text }: { text: string }) {
  return (
    <div className="text-muted-foreground grid h-full place-items-center p-6 text-sm">
      {text}
    </div>
  );
}

/** A group, plus the divider before it when it's the second. */
function EditorGroupFrag(props: {
  index: number;
  two: boolean;
  grow: number;
  workspaceId: string;
  user: CommentAuthor | null;
  areaRef: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <>
      {props.index === 1 ? <Divider areaRef={props.areaRef} /> : null}
      <EditorGroup {...props} />
    </>
  );
}

function EditorGroup({
  index,
  two,
  grow,
  workspaceId,
  user,
}: {
  index: number;
  two: boolean;
  grow: number;
  workspaceId: string;
  user: CommentAuthor | null;
}) {
  const group = useIdeStore((s) => s.groups[index]);
  const focused = useIdeStore((s) => s.focused === index);
  const focusGroup = useIdeStore((s) => s.focusGroup);
  if (!group) return null;
  const activeItem = group.tabs.find((t) => t.id === group.active) ?? null;
  const panelId = `ide-panel-${group.id}`;
  return (
    <section
      aria-label={two ? `Editor group ${index + 1}` : "Editor"}
      // On narrow screens two groups stack, one above the other.
      className={cn("flex min-h-0 min-w-0 flex-col", two && "max-md:border-b")}
      style={{ flex: `${grow} 1 0%` }}
      onPointerDownCapture={() => focusGroup(index)}
      onFocusCapture={() => focusGroup(index)}
    >
      {/* Absolutely filled, so editors that size to h-full get a definite height. */}
      <div
        id={panelId}
        role="tabpanel"
        {...(activeItem
          ? { "aria-labelledby": tabDomId(group.id, activeItem.id) }
          : { "aria-label": "No item open" })}
        className="relative min-h-0 flex-1"
      >
        <div className="absolute inset-0">
          {activeItem ? (
            // Keyed by id: a new tab gets a fresh editor; the old one saves as it unmounts.
            <ItemView
              key={activeItem.id}
              item={activeItem}
              group={index}
              active={focused}
              user={user}
            />
          ) : (
            <EmptyGroup />
          )}
        </div>
      </div>
    </section>
  );
}

function EmptyGroup() {
  return (
    <div className="grid h-full place-items-center p-8">
      <p className="text-muted-foreground max-w-xs text-center text-sm">
        Open something from the sidebar or press{" "}
        <kbd className="bg-muted text-foreground rounded px-1.5 py-0.5 font-sans text-xs">
          ⌘K
        </kbd>
      </p>
    </div>
  );
}

/** Drag to share the width between the two groups. */
function Divider({
  areaRef,
}: {
  areaRef: React.RefObject<HTMLDivElement | null>;
}) {
  const setSplit = useIdeStore((s) => s.setSplit);
  const split = useIdeStore((s) => s.split);
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const area = areaRef.current;
    if (!area) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !areaRef.current) return;
    const rect = areaRef.current.getBoundingClientRect();
    setSplit((e.clientX - rect.left) / rect.width);
  };
  const end = () => setDragging(false);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize editor groups"
      aria-valuemin={20}
      aria-valuemax={80}
      aria-valuenow={Math.round(split * 100)}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") setSplit(split - 0.05);
        else if (e.key === "ArrowRight") setSplit(split + 0.05);
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => setSplit(0.5)}
      className="group/divider relative w-px shrink-0 cursor-col-resize bg-border outline-none max-md:hidden"
    >
      {/* A wider grab area than the hairline. */}
      <span
        className={cn(
          "absolute inset-y-0 -left-1.5 w-3 transition-colors",
          dragging
            ? "bg-foreground/10"
            : "group-hover/divider:bg-foreground/5 group-focus-visible/divider:bg-foreground/10",
        )}
      />
    </div>
  );
}

/** A tab's DOM id (the panel is labelled by the active one). */
const tabDomId = (groupId: string, itemId: string) =>
  `ide-tab-${groupId}-${itemId}`;

function TabStrip({
  index,
  focused,
  two,
  workspaceId,
  panelId,
}: {
  index: number;
  focused: boolean;
  two: boolean;
  workspaceId: string;
  panelId: string;
}) {
  const group = useIdeStore((s) => s.groups[index])!;
  const activate = useIdeStore((s) => s.activate);
  const closeTab = useIdeStore((s) => s.closeTab);
  const openItem = useIdeStore((s) => s.openItem);
  const focusGroup = useIdeStore((s) => s.focusGroup);
  const listRef = useRef<HTMLDivElement>(null);

  const tabEls = () =>
    Array.from(
      listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [],
    );
  // Tablist keys: arrows/Home/End move focus (Enter or Space opens), Delete closes.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const tabs = tabEls();
    const at = tabs.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    let to: number | null = null;
    if (e.key === "ArrowRight") to = (at + 1) % tabs.length;
    else if (e.key === "ArrowLeft") to = (at - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = tabs.length - 1;
    else if (e.key === "Delete") {
      e.preventDefault();
      const id = group.tabs[at]?.id;
      if (!id) return;
      closeTab(index, id);
      // Keep focus in the strip, on the tab that's active now.
      requestAnimationFrame(() =>
        listRef.current
          ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
          ?.focus(),
      );
      return;
    }
    if (to === null) return;
    e.preventDefault();
    tabs[to]?.focus();
  };

  return (
    <div
      className={cn("flex min-w-0 items-center gap-0.5", !focused && two && "opacity-80")}
      onPointerDownCapture={() => focusGroup(index)}
    >
      <div
        ref={listRef}
        role="tablist"
        aria-label={two ? `Open items, group ${index + 1}` : "Open items"}
        onKeyDown={onKeyDown}
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
      >
        {group.tabs.map((tab) => (
          <Tab
            key={tab.id}
            tab={tab}
            domId={tabDomId(group.id, tab.id)}
            panelId={panelId}
            active={tab.id === group.active}
            dim={!focused && two}
            onActivate={() => activate(index, tab.id)}
            onClose={() => closeTab(index, tab.id)}
            onSide={() => openItem(tab, { side: true })}
          />
        ))}
      </div>
      {/* Outside the tablist: only tabs belong in it. */}
      <NewItemMenu
        workspaceId={workspaceId}
        onCreated={(item) => openItem(item)}
      />
    </div>
  );
}

/** Side by side and History for the focused group, then Share in its own slot. */
function GroupActions() {
  const two = useIdeStore((s) => s.groups.length === 2);
  const activeItem = useIdeStore(selectFocusedItem);
  const openItem = useIdeStore((s) => s.openItem);
  const toggleHistory = useIdeStore((s) => s.toggleHistory);
  const historyOpen = useIdeStore((s) => s.historyOpen);
  return (
    <>
      {activeItem ? (
        <IconButton
          label={two ? "Move to the other side" : "Open side by side"}
          icon={Columns2}
          onClick={() => openItem(activeItem, { side: true })}
        />
      ) : null}
      <HistoryButton open={historyOpen} onClick={toggleHistory} />
      {activeItem ? (
        <TopBarPortal slot="share">
          <TabShare item={activeItem} />
        </TopBarPortal>
      ) : null}
    </>
  );
}

function Tab({
  tab,
  domId,
  panelId,
  active,
  dim,
  onActivate,
  onClose,
  onSide,
}: {
  tab: IdeItem;
  domId: string;
  panelId: string;
  active: boolean;
  /** Active in the group that doesn't have focus. */
  dim: boolean;
  onActivate: () => void;
  onClose: () => void;
  onSide: () => void;
}) {
  const Icon = KIND_ICON[tab.kind];
  const title = tab.title || KIND_UNTITLED[tab.kind];
  return (
    <div
      role="presentation"
      className={cn(
        "group/tab flex h-8 max-w-[13rem] shrink-0 items-center rounded-lg text-sm transition-colors",
        active
          ? cn(
              "bg-muted font-medium",
              dim ? "text-foreground" : "text-foreground-strong",
            )
          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
      )}
    >
      <button
        type="button"
        role="tab"
        id={domId}
        aria-selected={active}
        aria-controls={panelId}
        // One Tab stop for the strip (the active tab); arrows move between tabs.
        tabIndex={active ? 0 : -1}
        title={title}
        onClick={(e) => (e.altKey ? onSide() : onActivate())}
        // Middle-click closes, like a browser tab.
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            onClose();
          }
        }}
        className="flex min-w-0 items-center gap-2 rounded-lg py-1 pr-1 pl-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon aria-hidden strokeWidth={1.8} className="size-3.5 shrink-0" />
        <span className="truncate">{title}</span>
      </button>
      <button
        type="button"
        aria-label={`Close ${title}`}
        // Not a Tab stop of its own: Delete on the tab closes it.
        tabIndex={-1}
        onClick={onClose}
        className={cn(
          "text-muted-foreground hover:bg-background hover:text-foreground mr-1 grid size-5 shrink-0 place-items-center rounded-md outline-none focus-visible:opacity-100",
          active ? "opacity-100" : "opacity-0 group-hover/tab:opacity-100",
        )}
      >
        <X className="size-3" />
      </button>
    </div>
  );
}

function IconButton({
  label,
  icon: Icon,
  onClick,
  pressed,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  pressed?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={pressed ? "secondary" : "ghost"}
          size="sm"
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
          className="text-muted-foreground hover:text-foreground-strong size-8 p-0"
        >
          <Icon className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** "+" at the end of the tabs: makes a new item and opens it here. */
function NewItemMenu({
  workspaceId,
  onCreated,
}: {
  workspaceId: string;
  onCreated: (item: IdeItem) => void;
}) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const create = useCallback(
    async (kind: IdeKind) => {
      setPending(true);
      try {
        const path = await createResource(kind, workspaceId);
        const id = path.split("/").pop()!;
        onCreated({ kind, id, title: "" });
        void invalidateItemLists(queryClient);
      } catch (err) {
        if (!handlePlanLimit(err))
          toast.error(
            err instanceof Error ? err.message : "Couldn't create it.",
          );
      } finally {
        setPending(false);
      }
    },
    [workspaceId, onCreated, queryClient],
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label="New"
          disabled={pending}
          className="text-muted-foreground hover:text-foreground-strong size-8 shrink-0 rounded-lg p-0"
        >
          <Plus className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-44">
        {(["page", "canvas", "stack", "deck"] as const).map((kind) => {
          const Icon = KIND_ICON[kind];
          return (
            <DropdownMenuItem key={kind} onSelect={() => void create(kind)}>
              <Icon className="size-4" />
              {
                {
                  page: "Note",
                  canvas: "Canvas",
                  stack: "Stack",
                  deck: "Deck",
                }[kind]
              }
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Share for the active tab, from the item its editor loaded. Stacks and decks
 * keep Share in their own header, so it shows here for notes and canvases.
 */
function TabShare({ item }: { item: IdeItem }) {
  const { data } = useIdeItemQuery(item, false);
  if (!data || (data.kind !== "page" && data.kind !== "canvas")) return null;
  const r = data.kind === "page" ? data.note : data.canvas;
  return (
    <ShareDialog
      kind={data.kind}
      id={r.id}
      title={r.title}
      myRole={r.myRole ?? "viewer"}
      initialLinkAccess={r.linkAccess}
      initialLinkRole={r.linkRole}
    />
  );
}
