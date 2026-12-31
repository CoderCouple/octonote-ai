"use client";

/**
 * History: a right-hand drawer over the editor. Save a named version of the
 * whole project, browse versions and the open item's recent changes, see an
 * item as it was (with what changed since marked on the page), and restore
 * the whole version or just this item. Restoring is a normal save, so open
 * editors reload in place and it can be undone from here again.
 *
 * A stack has no history of its own: its note and canvas each keep theirs,
 * and a version lists them as a page and a canvas carrying `stackId`.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@octonote/api-client";
import { ChevronLeft, FileText, Layers, Presentation, Shapes, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { clientApi } from "@/lib/api/client-fetch";
import { followLive } from "@/lib/live/live-hub";
import { cn } from "@/lib/utils";
import {
  SINGLE_REVISION_RESTORE,
  getRevisionApi,
  historyKeys,
  listRevisionsApi,
  listVersionsApi,
  restoreRevisionApi,
  restoreVersionApi,
  saveVersionApi,
} from "../api";
import { contentLines, diffLines, diffStats, type DiffOp } from "../lib/diff";
import { relativeTime, whoLabel } from "../lib/format";
import type { HistoryItemRef, OpenItemKind, RevisedKind, Revision, Version, VersionItem } from "../types";
import type { PagePreview } from "./diff-overlay";

type AccessRole = "owner" | "editor" | "viewer";

const KIND_WORD: Record<OpenItemKind, string> = { page: "note", canvas: "canvas", deck: "deck", stack: "stack" };
const KIND_ICON: Record<RevisedKind, typeof FileText> = { page: FileText, canvas: Shapes, deck: Presentation };
const ITEM_SEGMENT: Record<OpenItemKind, string> = { page: "pages", canvas: "canvases", deck: "decks", stack: "stacks" };

/** While the drawer is open its lists refresh this often (this tab's own autosaves never come over the live stream). */
const REFRESH_MS = 15_000;

const canEdit = (role: AccessRole | undefined) => role === "owner" || role === "editor";

/** One item with revisions: the open note/canvas/deck, or one half of the open stack. */
interface Target {
  kind: RevisedKind;
  id: string;
  /** Shown for a stack's halves ("Note", "Canvas"); null for a lone item. */
  part: string | null;
}

type Selection = { type: "version"; version: Version } | { type: "revision"; target: Target; revision: Revision };

const selectionKey = (s: Selection) => (s.type === "version" ? `v:${s.version.id}` : `r:${s.target.id}:${s.revision.revision}`);

/** The open item's entries in a version: itself, or a stack's note and canvas. */
function itemsInVersion(version: Version, item: HistoryItemRef): VersionItem[] {
  return item.kind === "stack" ? version.items.filter((i) => i.stackId === item.id) : version.items.filter((i) => i.id === item.id);
}

function revisionsQuery(target: Target) {
  return {
    queryKey: historyKeys.revisions(target.kind, target.id),
    queryFn: () => listRevisionsApi(target.kind, target.id),
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
  } as const;
}

export interface HistoryDrawerProps {
  /** The project the open item is in; null for a standalone item (no project versions then). */
  projectId: string | null;
  /** The active tab's item, or null when only the project is open. */
  item: HistoryItemRef | null;
  onClose: () => void;
  /**
   * The selected version or revision, ready to show on the page (DiffOverlay),
   * or null when nothing is selected. Called with null when the drawer closes.
   */
  onPreviewChange?: (preview: PagePreview | null) => void;
}

export function HistoryDrawer({ projectId, item, onClose, onPreviewChange }: HistoryDrawerProps) {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<Selection | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const detailRef = useRef<HTMLParagraphElement>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  /** The row to focus again after Back; null = the heading. */
  const returnTo = useRef<string | null>(null);
  const firstRender = useRef(true);

  // Opening moves focus into the drawer; closing gives it back (normally to the History button).
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    headingRef.current?.focus();
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);

  // A different tab shows its own history.
  useEffect(() => {
    returnTo.current = null;
    setSelected(null);
  }, [item?.id, projectId]);

  // Keep focus on something visible as the view changes: the detail title, or the row it came from.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (selected) detailRef.current?.focus();
    else (returnTo.current ? rowRefs.current.get(returnTo.current) : null)?.focus() ?? headingRef.current?.focus();
  }, [selected]);

  const open = useCallback((s: Selection) => {
    returnTo.current = selectionKey(s);
    setSelected(s);
  }, []);
  const back = useCallback(() => setSelected(null), []);
  const previewCb = useRef(onPreviewChange);
  previewCb.current = onPreviewChange;
  const showPreview = useCallback((p: PagePreview | null) => previewCb.current?.(p), []);
  // Nothing selected (or the drawer gone): nothing previewed on the page.
  useEffect(() => {
    if (!selected) showPreview(null);
  }, [selected, showPreview]);
  useEffect(() => () => showPreview(null), [showPreview]);
  const afterRestore = useCallback(() => {
    returnTo.current = null;
    setSelected(null);
  }, []);
  const setRowRef = useCallback(
    (key: string) => (el: HTMLButtonElement | null) => {
      if (el) rowRefs.current.set(key, el);
      else rowRefs.current.delete(key);
    },
    [],
  );

  // Escape only when focus is in the drawer, so it never steals one meant for the editor, canvas or a popover.
  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    if (selected) back();
    else onClose();
  };

  const me = useQuery({
    queryKey: ["me", "id"],
    queryFn: () => clientApi.get<{ user: { id: string; name?: string | null } }>("/me"),
    staleTime: 5 * 60_000,
  });
  const project = useQuery({
    queryKey: ["projects", projectId, "summary"],
    queryFn: () => clientApi.get<{ project: { name: string; myRole?: AccessRole } }>(`/projects/${projectId}`),
    enabled: !!projectId,
    staleTime: 60_000,
  });
  // A standalone item: its own role decides whether it can be restored. A stack: also the ids of its pair.
  const itemMeta = useQuery({
    queryKey: ["history", "item-meta", item?.kind, item?.id],
    queryFn: () =>
      clientApi.get<{ myRole?: AccessRole; noteId?: string | null; canvasId?: string | null }>(`/${ITEM_SEGMENT[item!.kind]}/${item!.id}`),
    enabled: !!item && (!projectId || item.kind === "stack"),
    staleTime: 60_000,
  });

  const myUserId = me.data?.user.id ?? null;
  const projectRole = project.data?.project.myRole;
  const canEditProject = canEdit(projectRole);
  const canEditItem = canEditProject || canEdit(itemMeta.data?.myRole);
  const projectName = project.data?.project.name;

  const targets = useMemo<Target[]>(() => {
    if (!item) return [];
    if (item.kind !== "stack") return [{ kind: item.kind, id: item.id, part: null }];
    const pair = itemMeta.data;
    const list: Target[] = [];
    if (pair?.noteId) list.push({ kind: "page", id: pair.noteId, part: "Note" });
    if (pair?.canvasId) list.push({ kind: "canvas", id: pair.canvasId, part: "Canvas" });
    return list;
  }, [item, itemMeta.data]);

  // Changes made elsewhere (another tab, the CLI, an agent) refresh the open item's revisions at once.
  useEffect(() => {
    const offs = targets.map((t) =>
      followLive(t.id, () => {
        void qc.invalidateQueries({ queryKey: historyKeys.revisions(t.kind, t.id) });
      }),
    );
    return () => offs.forEach((off) => off());
  }, [targets, qc]);

  const versions = useQuery({
    queryKey: historyKeys.versions(projectId ?? ""),
    queryFn: () => listVersionsApi(projectId!),
    enabled: !!projectId,
    refetchOnWindowFocus: true,
  });

  return (
    <aside
      aria-label="History"
      onKeyDown={onKeyDown}
      className={cn(
        // Placed in the IDE area's overlay layer (IdeShell), not the window, so it never covers the chat panel.
        "bg-popover text-popover-foreground border-border absolute right-3 z-40 flex flex-col overflow-hidden rounded-xl border shadow-lg",
        // Under the tab strip (3rem), so its History, side-by-side and Share stay usable.
        "top-[3.75rem] bottom-3 w-[min(420px,calc(100%-1.5rem))]",
        "animate-in slide-in-from-right-4 fade-in-0 duration-200",
      )}
    >
      <header className="border-border flex items-start gap-2 border-b px-4 py-3">
        {selected ? (
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:text-foreground-strong hover:bg-accent -ml-2 size-8 shrink-0 rounded-lg"
            aria-label="Back to history"
            onClick={back}
          >
            <ChevronLeft className="size-4" />
          </Button>
        ) : null}
        <div className="min-w-0 flex-1">
          <h2 ref={headingRef} tabIndex={-1} className="text-foreground-strong text-sm font-semibold outline-none">
            History
          </h2>
          <p className="text-muted-foreground truncate text-xs">
            {projectId
              ? `${projectName ?? (project.isError ? "Project" : "…")} · whole project`
              : item
                ? `${item.title || "Untitled"} · this ${KIND_WORD[item.kind]}`
                : "Nothing open"}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="text-muted-foreground hover:text-foreground-strong hover:bg-accent -mr-2 size-8 shrink-0 rounded-lg"
          aria-label="Close history"
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {selected ? (
          <SelectionDetail
            key={selectionKey(selected)}
            titleRef={detailRef}
            selection={selected}
            item={item}
            targets={targets}
            projectId={projectId}
            myUserId={myUserId}
            canRestoreProject={canEditProject}
            canRestoreItem={canEditItem}
            onDone={afterRestore}
            onPreview={showPreview}
            onExit={back}
          />
        ) : (
          <div className="flex flex-col gap-6 px-4 py-4">
            {projectId && canEditProject ? <SaveVersionForm projectId={projectId} /> : null}
            {projectId ? (
              <Section title="Versions" hint="Named snapshots of every note, canvas and deck in the project.">
                <QueryList
                  query={versions}
                  empty={canEditProject ? "No versions yet. Save one to mark a point you can come back to." : "No versions yet."}
                  render={(list) =>
                    list.map((v) => {
                      const s: Selection = { type: "version", version: v };
                      return (
                        <Row
                          key={v.id}
                          buttonRef={setRowRef(selectionKey(s))}
                          title={v.message || "Untitled version"}
                          meta={`${whoLabel(v.createdBy, v.via, v.agent, myUserId)} · ${relativeTime(v.createdAt)}`}
                          onClick={() => open(s)}
                        />
                      );
                    })
                  }
                />
              </Section>
            ) : null}
            {item ? (
              item.kind === "stack" && targets.length === 0 ? (
                <Section title={`${item.title || "Untitled"} · recent changes`}>
                  {itemMeta.isError ? (
                    <p className="text-muted-foreground px-2 py-1 text-sm">{errorText(itemMeta.error, "Couldn't load history.")}</p>
                  ) : itemMeta.isPending ? (
                    <ListSkeleton />
                  ) : (
                    <p className="text-muted-foreground px-2 py-1 text-sm">No saved changes to this stack yet.</p>
                  )}
                </Section>
              ) : (
                targets.map((t) => (
                  <RevisionList
                    key={t.id}
                    target={t}
                    title={`${item.title || "Untitled"}${t.part ? ` · ${t.part.toLowerCase()}` : ""} · recent changes`}
                    empty={`No saved changes to this ${t.part ? t.part.toLowerCase() : KIND_WORD[item.kind]} yet.`}
                    myUserId={myUserId}
                    setRowRef={setRowRef}
                    onOpen={open}
                  />
                ))
              )
            ) : null}
            {!projectId && !item ? (
              <p className="text-muted-foreground text-sm">Open a note, canvas or deck to see its history.</p>
            ) : null}
          </div>
        )}
      </div>
    </aside>
  );
}

// --- Save version ------------------------------------------------------------

function SaveVersionForm({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const [message, setMessage] = useState("");
  const save = useMutation({
    mutationFn: () => saveVersionApi(projectId, message.trim()),
    onSuccess: (version) => {
      setMessage("");
      qc.setQueryData<Version[]>(historyKeys.versions(projectId), (old) => [version, ...(old ?? []).filter((v) => v.id !== version.id)]);
      toast("Version saved");
    },
    onError: (err) => toast.error(errorText(err, "Couldn't save the version.")),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (message.trim() && !save.isPending) save.mutate();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <div className="flex gap-2">
        <Input
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Name what changed"
          aria-label="Name what changed"
          maxLength={200}
          className="h-9 rounded-lg"
        />
        <Button type="submit" size="sm" className="h-9 shrink-0 rounded-lg" disabled={!message.trim() || save.isPending}>
          {save.isPending ? "Saving…" : "Save version"}
        </Button>
      </div>
    </form>
  );
}

// --- Lists -------------------------------------------------------------------

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-muted-foreground truncate text-xs font-medium">{title}</h3>
      {hint ? <p className="text-foreground-subtle -mt-1 text-xs">{hint}</p> : null}
      <div className="-mx-2 flex flex-col">{children}</div>
    </section>
  );
}

function RevisionList({
  target,
  title,
  empty,
  myUserId,
  setRowRef,
  onOpen,
}: {
  target: Target;
  title: string;
  empty: string;
  myUserId: string | null;
  setRowRef: (key: string) => (el: HTMLButtonElement | null) => void;
  onOpen: (s: Selection) => void;
}) {
  const revisions = useQuery(revisionsQuery(target));
  return (
    <Section title={title}>
      <QueryList
        query={revisions}
        empty={empty}
        render={(list) =>
          list.map((r, i) => {
            const s: Selection = { type: "revision", target, revision: r };
            return (
              <Row
                key={r.revision}
                buttonRef={setRowRef(selectionKey(s))}
                title={i === 0 ? "Current version" : `Change ${r.revision}`}
                meta={`${whoLabel(r.savedBy, r.via, r.agent, myUserId)} · ${relativeTime(r.savedAt)}`}
                onClick={() => onOpen(s)}
              />
            );
          })
        }
      />
    </Section>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-2 px-2 py-1" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-col gap-1.5 py-1">
          <Skeleton className="h-3.5 w-2/3" />
          <Skeleton className="h-3 w-1/3" />
        </div>
      ))}
    </div>
  );
}

function QueryList<T>({
  query,
  empty,
  render,
}: {
  query: { data?: T[]; isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  empty: string;
  render: (list: T[]) => ReactNode;
}) {
  if (query.isPending) return <ListSkeleton />;
  if (query.isError && !query.data)
    return (
      <div className="text-muted-foreground flex items-center gap-2 px-2 py-1 text-sm">
        <span>{errorText(query.error, "Couldn't load history.")}</span>
        <Button variant="ghost" size="sm" className="hover:bg-accent h-7 rounded-lg px-2" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    );
  if (!query.data?.length) return <p className="text-muted-foreground px-2 py-1 text-sm">{empty}</p>;
  return <>{render(query.data)}</>;
}

function Row({
  title,
  meta,
  onClick,
  buttonRef,
}: {
  title: string;
  meta: string;
  onClick: () => void;
  buttonRef?: (el: HTMLButtonElement | null) => void;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onClick}
      className="hover:bg-accent focus-visible:bg-accent focus-visible:ring-ring flex w-full flex-col items-start gap-0.5 rounded-lg px-2 py-2 text-left outline-none focus-visible:ring-2"
    >
      <span className="text-foreground-strong w-full truncate text-sm">{title}</span>
      <span className="text-muted-foreground w-full truncate text-xs">{meta}</span>
    </button>
  );
}

// --- A selected version or revision ------------------------------------------

function SelectionDetail({
  titleRef,
  selection,
  item,
  targets,
  projectId,
  myUserId,
  canRestoreProject,
  canRestoreItem,
  onDone,
  onPreview,
  onExit,
}: {
  titleRef: Ref<HTMLParagraphElement>;
  selection: Selection;
  item: HistoryItemRef | null;
  targets: Target[];
  projectId: string | null;
  myUserId: string | null;
  canRestoreProject: boolean;
  canRestoreItem: boolean;
  onDone: () => void;
  onPreview: (preview: PagePreview | null) => void;
  onExit: () => void;
}) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<"version" | "item" | null>(null);
  /** Each preview's diff once loaded, by item id (for the page overlay). */
  const [opsById, setOpsById] = useState<Record<string, DiffOp[]>>({});
  const reportOps = useCallback((id: string, ops: DiffOp[] | null) => {
    setOpsById((m) => {
      if (ops === null) {
        if (!(id in m)) return m;
        const rest = { ...m };
        delete rest[id];
        return rest;
      }
      return m[id] === ops ? m : { ...m, [id]: ops };
    });
  }, []);

  const version = selection.type === "version" ? selection.version : null;
  const revisionTarget = selection.type === "revision" ? selection.target : null;
  // The open item's entries in this version (a stack has two: its note and canvas).
  const versionParts = useMemo(() => (version && item ? itemsInVersion(version, item) : []), [version, item]);

  const targetRevisions = useQuery({ ...revisionsQuery(revisionTarget ?? { kind: "page", id: "", part: null }), enabled: !!revisionTarget });
  const currentRevision = targetRevisions.data?.[0]?.revision ?? null;
  const isCurrent = selection.type === "revision" && selection.revision.revision === currentRevision;

  const restore = useMutation({
    mutationFn: async (scope: "version" | "item") => {
      if (version) return restoreVersionApi(version.id, scope === "item" ? versionParts.map((p) => p.id) : undefined);
      if (!revisionTarget || selection.type !== "revision") throw new Error("Nothing to restore.");
      // Restore on top of what's there now, not what the list showed when it was loaded.
      const fresh = await qc.fetchQuery({ ...revisionsQuery(revisionTarget), staleTime: 0 });
      const base = fresh[0]?.revision;
      if (base === undefined) throw new Error("Nothing to restore.");
      return restoreRevisionApi(revisionTarget.kind, revisionTarget.id, selection.revision.revision, base);
    },
    onSuccess: (res, scope) => {
      void qc.invalidateQueries({ queryKey: historyKeys.all });
      const skipped = "skipped" in res ? (res.skipped ?? []) : [];
      if ("restored" in res && skipped.length > 0) {
        const total = res.restored.length + skipped.length;
        const reasons = [...new Set(skipped.map((s) => s.reason))].join("; ");
        toast.warning(
          `Restored ${res.restored.length} of ${total}. ${skipped.length === 1 ? "1 item" : `${skipped.length} items`} couldn't be restored: ${reasons}`,
        );
      } else {
        toast(scope === "version" ? "Project restored" : `${capitalise(KIND_WORD[item?.kind ?? "page"])} restored`);
      }
      onDone();
    },
    onError: (err) => {
      setConfirm(null);
      if (err instanceof ApiError && err.status === 409) {
        void qc.invalidateQueries({ queryKey: historyKeys.all });
        toast.error("It changed while you were looking. Check the latest version and try again.");
      } else toast.error(errorText(err, "Couldn't restore."));
    },
  });

  const title =
    selection.type === "version"
      ? selection.version.message || "Untitled version"
      : `${selection.target.part ? `${selection.target.part} · ` : ""}${isCurrent ? "Current version" : `Change ${selection.revision.revision}`}`;
  const meta =
    selection.type === "version"
      ? `${whoLabel(selection.version.createdBy, selection.version.via, selection.version.agent, myUserId)} · ${relativeTime(selection.version.createdAt)}`
      : `${whoLabel(selection.revision.savedBy, selection.revision.via, selection.revision.agent, myUserId)} · ${relativeTime(selection.revision.savedAt)}`;

  const canRestoreVersion = !!version && canRestoreProject && !!projectId;
  const canRestoreThis =
    !!item && canRestoreItem && (version ? versionParts.length > 0 : SINGLE_REVISION_RESTORE && !isCurrent && currentRevision !== null);

  // What to preview: each of the open item's entries in the version, or the one selected revision.
  const previews: { target: Target; revision: number }[] = version
    ? versionParts.map((p) => ({
        target: targets.find((t) => t.id === p.id) ?? { kind: p.kind, id: p.id, part: null },
        revision: p.revision,
      }))
    : selection.type === "revision"
      ? [{ target: selection.target, revision: selection.revision.revision }]
      : [];

  // Show it on the page too, once every part has loaded.
  const previewKey = previews.map((p) => `${p.target.id}:${p.revision}`).join(",");
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  useEffect(() => {
    if (previews.length === 0 || previews.some((p) => !opsById[p.target.id])) return onPreview(null);
    onPreview({
      title,
      sections: previews.map((p) => ({
        key: p.target.id,
        part: previews.length > 1 ? p.target.part : null,
        kind: p.target.kind,
        ops: opsById[p.target.id]!,
      })),
      exit: () => exitRef.current(),
    });
    // `previews` is rebuilt every render; previewKey names what it holds.
  }, [previewKey, opsById, title, onPreview]);

  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      <div className="min-w-0" aria-live="polite">
        <p ref={titleRef} tabIndex={-1} className="text-foreground-strong text-sm font-medium break-words outline-none">
          {title}
        </p>
        <p className="text-muted-foreground text-xs">{meta}</p>
      </div>

      {confirm ? (
        <ConfirmRestore
          text={
            confirm === "version"
              ? `Bring every note, canvas and deck in the project back to “${version?.message || "this version"}”?`
              : `Bring “${item?.title || "Untitled"}” back to how it was then?`
          }
          pending={restore.isPending}
          onCancel={() => setConfirm(null)}
          onConfirm={() => restore.mutate(confirm)}
        />
      ) : canRestoreVersion || canRestoreThis ? (
        <div className="flex flex-wrap gap-2">
          {canRestoreVersion ? (
            <Button size="sm" className="rounded-lg" onClick={() => setConfirm("version")}>
              Restore whole project
            </Button>
          ) : null}
          {canRestoreThis && item ? (
            <Button size="sm" variant={canRestoreVersion ? "outline" : "default"} className="rounded-lg" onClick={() => setConfirm("item")}>
              {version ? `Restore just this ${KIND_WORD[item.kind]}` : `Restore this ${KIND_WORD[item.kind]}`}
            </Button>
          ) : null}
        </div>
      ) : null}

      {previews.length > 0 ? (
        previews.map((p) => (
          <RevisionPreview
            key={p.target.id}
            target={p.target}
            revision={p.revision}
            showPart={previews.length > 1}
            onOps={reportOps}
          />
        ))
      ) : item && version ? (
        <p className="text-muted-foreground text-sm">“{item.title || "Untitled"}” wasn&apos;t in the project when this version was saved.</p>
      ) : null}

      {version ? <VersionItems items={version.items} /> : null}
    </div>
  );
}

function ConfirmRestore({
  text,
  pending,
  onCancel,
  onConfirm,
}: {
  text: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div role="alertdialog" aria-label="Confirm restore" className="bg-accent border-border flex flex-col gap-3 rounded-lg border p-3">
      <div className="text-sm">
        <p className="text-foreground-strong">{text}</p>
        <p className="text-muted-foreground mt-1 text-xs">
          It&apos;s saved as a new change, so nothing is lost: you can come back here and undo it.
        </p>
      </div>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" className="hover:bg-background rounded-lg" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button size="sm" className="rounded-lg" onClick={onConfirm} disabled={pending} autoFocus>
          {pending ? "Restoring…" : "Restore"}
        </Button>
      </div>
    </div>
  );
}

function VersionItems({ items }: { items: VersionItem[] }) {
  if (items.length === 0) return <p className="text-muted-foreground text-sm">This version is empty.</p>;
  return (
    <Section title={`In this version · ${items.length}`}>
      {items.map((i) => {
        const Icon = i.stackId ? Layers : KIND_ICON[i.kind];
        return (
          <div key={`${i.kind}:${i.id}`} className="flex items-center gap-2 px-2 py-1.5 text-sm">
            <Icon className="text-muted-foreground size-3.5 shrink-0" />
            <span className="text-foreground min-w-0 flex-1 truncate">{i.title || "Untitled"}</span>
            {i.stackId ? <span className="text-foreground-subtle shrink-0 text-xs">{KIND_WORD[i.kind]}</span> : null}
          </div>
        );
      })}
    </Section>
  );
}

// --- Preview with changes ----------------------------------------------------

function RevisionPreview({
  target,
  revision,
  showPart,
  onOps,
}: {
  target: Target;
  revision: number;
  showPart: boolean;
  onOps?: (id: string, ops: DiffOp[] | null) => void;
}) {
  const { kind, id } = target;
  const [showChanges, setShowChanges] = useState(true);
  // "Now" is the newest revision, kept fresh while the drawer is open.
  const revisions = useQuery(revisionsQuery(target));
  const current = revisions.data?.[0]?.revision ?? null;
  const then = useQuery({
    queryKey: historyKeys.revision(kind, id, revision),
    queryFn: () => getRevisionApi(kind, id, revision),
    staleTime: Infinity,
  });
  const now = useQuery({
    queryKey: historyKeys.revision(kind, id, current ?? -1),
    queryFn: () => getRevisionApi(kind, id, current!),
    enabled: current !== null && current !== revision,
    staleTime: Infinity,
  });

  const ops = useMemo<DiffOp[] | null>(() => {
    if (!then.data || current === null) return null;
    const before = contentLines(kind, then.data);
    if (current === revision) return before.map((text) => ({ type: "same", text }));
    if (!now.data) return null;
    // Read as "what changed since then": lines added since are tinted, lines gone since are struck through.
    return diffLines(before, contentLines(kind, now.data));
  }, [kind, then.data, now.data, current, revision]);
  useEffect(() => {
    onOps?.(id, ops);
  }, [onOps, id, ops]);
  useEffect(() => () => onOps?.(id, null), [onOps, id]);

  const failed = then.isError || now.isError || (revisions.isError && !revisions.data);
  if (failed)
    return <p className="text-muted-foreground text-sm">{errorText(then.error ?? now.error ?? revisions.error, "Couldn't load this version.")}</p>;
  if (!ops)
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );

  const stats = diffStats(ops);
  const shown = showChanges ? ops : ops.filter((o) => o.type !== "added");
  const changed = current !== revision;
  const summary = changed ? (stats.added || stats.removed ? `Since then: ${stats.added} added · ${stats.removed} removed` : "Same as now") : "As it is now";

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 className="text-muted-foreground min-w-0 flex-1 truncate text-xs font-medium">
          {showPart && target.part ? `${target.part} · ${summary}` : summary}
        </h3>
        {changed && (stats.added || stats.removed) ? (
          <div className="bg-accent flex rounded-lg p-0.5 text-xs" role="group" aria-label="Preview mode">
            <ModeButton active={showChanges} onClick={() => setShowChanges(true)}>
              Changes
            </ModeButton>
            <ModeButton active={!showChanges} onClick={() => setShowChanges(false)}>
              As it was
            </ModeButton>
          </div>
        ) : null}
      </div>
      <div
        className={cn(
          "border-border bg-background max-h-[50vh] overflow-y-auto rounded-lg border px-3 py-2.5 text-sm leading-relaxed",
          kind === "page" && "font-serif text-[15px]",
        )}
        aria-label="Read-only preview"
      >
        {shown.length === 0 ? (
          <p className="text-muted-foreground font-sans text-sm">Empty</p>
        ) : (
          shown.map((op, i) => (
            <div
              key={i}
              className={cn(
                "-mx-1.5 rounded px-1.5 break-words whitespace-pre-wrap",
                // Added since: a tint plus a hairline on the left, so it reads in both themes without relying on the tint alone.
                showChanges && op.type === "added" && "bg-accent text-foreground-strong border-foreground-subtle rounded-l-none border-l-2",
                op.type === "removed" && (showChanges ? "text-muted-foreground line-through" : ""),
              )}
            >
              {showChanges && op.type !== "same" ? (
                <span className="sr-only">{op.type === "added" ? "Added since: " : "Removed since: "}</span>
              ) : null}
              {op.text}
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function ModeButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "focus-visible:ring-ring rounded-md px-2 py-0.5 outline-none focus-visible:ring-2",
        active ? "bg-background text-foreground-strong font-medium shadow-sm" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

// --- Helpers -----------------------------------------------------------------

function errorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 404) return "Not found, or you no longer have access.";
    if (err.status === 403) return "You don't have access to this.";
    return err.reason || fallback;
  }
  return fallback;
}

function capitalise(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
