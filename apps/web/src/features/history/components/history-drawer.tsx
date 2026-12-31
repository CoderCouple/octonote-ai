"use client";

/**
 * History: a right-hand drawer over the editor. Save a named version of the
 * whole project, browse versions and the open item's recent changes, see an
 * item as it was (with what changed since marked on the page), and restore
 * the whole version or just this item. Restoring is a normal save, so open
 * editors reload in place and it can be undone from here again.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@octonote/api-client";
import { ChevronLeft, FileText, Layers, PenLine, Presentation, Shapes, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { clientApi } from "@/lib/api/client-fetch";
import { cn } from "@/lib/utils";
import {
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
import type { HistoryItemRef, RevisedKind, Revision, Version, VersionItem, VersionItemKind } from "../types";

type AccessRole = "owner" | "editor" | "viewer";

const KIND_WORD: Record<VersionItemKind, string> = { page: "note", canvas: "canvas", deck: "deck", stack: "stack" };
const KIND_ICON: Record<VersionItemKind, typeof FileText> = { page: FileText, canvas: Shapes, deck: Presentation, stack: Layers };
const ITEM_SEGMENT: Record<VersionItemKind, string> = { page: "pages", canvas: "canvases", deck: "decks", stack: "stacks" };

const isRevised = (kind: VersionItemKind): kind is RevisedKind => kind !== "stack";
const canEdit = (role: AccessRole | undefined) => role === "owner" || role === "editor";

type Selection = { type: "version"; version: Version } | { type: "revision"; revision: Revision };

export interface HistoryDrawerProps {
  /** The project the open item is in; null for a standalone item (no project versions then). */
  projectId: string | null;
  /** The active tab's item, or null when only the project is open. */
  item: HistoryItemRef | null;
  onClose: () => void;
}

export function HistoryDrawer({ projectId, item, onClose }: HistoryDrawerProps) {
  const [selected, setSelected] = useState<Selection | null>(null);

  // A different tab shows its own history.
  useEffect(() => setSelected(null), [item?.id, projectId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (selected) setSelected(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, onClose]);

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
  // A standalone item: its own role decides whether it can be restored.
  const itemMeta = useQuery({
    queryKey: ["history", "item-role", item?.kind, item?.id],
    queryFn: () => clientApi.get<{ myRole?: AccessRole }>(`/${ITEM_SEGMENT[item!.kind]}/${item!.id}`),
    enabled: !projectId && !!item,
    staleTime: 60_000,
  });

  const myUserId = me.data?.user.id ?? null;
  const projectRole = project.data?.project.myRole;
  const canEditProject = canEdit(projectRole);
  const canEditItem = canEditProject || canEdit(itemMeta.data?.myRole);
  const projectName = project.data?.project.name;

  const versions = useQuery({
    queryKey: historyKeys.versions(projectId ?? ""),
    queryFn: () => listVersionsApi(projectId!),
    enabled: !!projectId,
  });
  const revisedItem = item && isRevised(item.kind) ? { kind: item.kind, id: item.id } : null;
  const revisions = useQuery({
    queryKey: historyKeys.revisions(revisedItem?.kind ?? "page", revisedItem?.id ?? ""),
    queryFn: () => listRevisionsApi(revisedItem!.kind, revisedItem!.id),
    enabled: !!revisedItem,
  });
  const currentRevision = revisions.data?.[0]?.revision ?? null;

  return (
    <aside
      aria-label="History"
      className={cn(
        "bg-popover text-popover-foreground border-border fixed right-3 bottom-3 z-40 flex flex-col overflow-hidden rounded-xl border shadow-lg",
        "top-[calc(env(safe-area-inset-top,0px)+3.75rem)] w-[min(420px,calc(100vw-1.5rem))]",
        "animate-in slide-in-from-right-4 fade-in-0 duration-200",
      )}
    >
      <header className="border-border flex items-start gap-2 border-b px-4 py-3">
        {selected ? (
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:text-foreground-strong -ml-2 size-8 shrink-0 rounded-lg"
            aria-label="Back to history"
            onClick={() => setSelected(null)}
          >
            <ChevronLeft className="size-4" />
          </Button>
        ) : null}
        <div className="min-w-0 flex-1">
          <h2 className="text-foreground-strong text-sm font-semibold">History</h2>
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
          className="text-muted-foreground hover:text-foreground-strong -mr-2 size-8 shrink-0 rounded-lg"
          aria-label="Close history"
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {selected ? (
          <SelectionDetail
            selection={selected}
            item={item}
            projectId={projectId}
            myUserId={myUserId}
            currentRevision={currentRevision}
            canRestoreProject={canEditProject}
            canRestoreItem={canEditItem}
            onDone={() => setSelected(null)}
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
                    list.map((v) => (
                      <Row
                        key={v.id}
                        title={v.message || "Untitled version"}
                        meta={`${whoLabel(v.createdBy, v.via, v.agent, myUserId)} · ${relativeTime(v.createdAt)}`}
                        onClick={() => setSelected({ type: "version", version: v })}
                      />
                    ))
                  }
                />
              </Section>
            ) : null}
            {item ? (
              revisedItem ? (
                <Section title={`${item.title || "Untitled"} · recent changes`}>
                  <QueryList
                    query={revisions}
                    empty={`No saved changes to this ${KIND_WORD[item.kind]} yet.`}
                    render={(list) =>
                      list.map((r, i) => (
                        <Row
                          key={r.revision}
                          title={i === 0 ? "Current version" : `Change ${r.revision}`}
                          meta={`${whoLabel(r.savedBy, r.via, r.agent, myUserId)} · ${relativeTime(r.savedAt)}`}
                          onClick={() => setSelected({ type: "revision", revision: r })}
                        />
                      ))
                    }
                  />
                </Section>
              ) : (
                <p className="text-muted-foreground text-xs">
                  A stack&apos;s changes are kept on its note and canvas: open either to see them.
                </p>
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
      <div className="flex items-center gap-2">
        <Button type="button" variant="ghost" size="sm" disabled className="text-muted-foreground -ml-2 h-7 gap-1.5 rounded-lg px-2">
          <PenLine className="size-3.5" />
          Start a draft
        </Button>
        <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[11px]">Coming soon</span>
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

function QueryList<T>({
  query,
  empty,
  render,
}: {
  query: { data?: T[]; isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  empty: string;
  render: (list: T[]) => ReactNode;
}) {
  if (query.isPending)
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
  if (query.isError)
    return (
      <div className="text-muted-foreground flex items-center gap-2 px-2 py-1 text-sm">
        <span>{errorText(query.error, "Couldn't load history.")}</span>
        <Button variant="ghost" size="sm" className="h-7 rounded-lg px-2" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    );
  if (!query.data?.length) return <p className="text-muted-foreground px-2 py-1 text-sm">{empty}</p>;
  return <>{render(query.data)}</>;
}

function Row({ title, meta, onClick }: { title: string; meta: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="hover:bg-muted focus-visible:bg-muted flex w-full flex-col items-start gap-0.5 rounded-lg px-2 py-2 text-left outline-none"
    >
      <span className="text-foreground-strong w-full truncate text-sm">{title}</span>
      <span className="text-muted-foreground w-full truncate text-xs">{meta}</span>
    </button>
  );
}

// --- A selected version or revision ------------------------------------------

function SelectionDetail({
  selection,
  item,
  projectId,
  myUserId,
  currentRevision,
  canRestoreProject,
  canRestoreItem,
  onDone,
}: {
  selection: Selection;
  item: HistoryItemRef | null;
  projectId: string | null;
  myUserId: string | null;
  currentRevision: number | null;
  canRestoreProject: boolean;
  canRestoreItem: boolean;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<"version" | "item" | null>(null);

  const version = selection.type === "version" ? selection.version : null;
  const versionItem: VersionItem | undefined = version && item ? version.items.find((i) => i.id === item.id) : undefined;
  // Which revision of the open item to preview.
  const previewRevision = selection.type === "revision" ? selection.revision.revision : (versionItem?.revision ?? null);
  const previewKind = item && isRevised(item.kind) ? item.kind : null;

  const restore = useMutation({
    mutationFn: async (scope: "version" | "item") => {
      if (version) return restoreVersionApi(version.id, scope === "item" && item ? [item.id] : undefined);
      // A single revision: save its content on top of the current one.
      if (!item || !previewKind || previewRevision === null || currentRevision === null) throw new Error("Nothing to restore.");
      const content = await qc.fetchQuery({
        queryKey: historyKeys.revision(previewKind, item.id, previewRevision),
        queryFn: () => getRevisionApi(previewKind, item.id, previewRevision),
      });
      return restoreRevisionApi(previewKind, item.id, content, currentRevision);
    },
    onSuccess: (_res, scope) => {
      void qc.invalidateQueries({ queryKey: historyKeys.all });
      toast(scope === "version" ? "Project restored" : `${capitalise(KIND_WORD[item?.kind ?? "page"])} restored`);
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
    selection.type === "version" ? selection.version.message || "Untitled version" : previewRevision === currentRevision ? "Current version" : `Change ${previewRevision}`;
  const meta =
    selection.type === "version"
      ? `${whoLabel(selection.version.createdBy, selection.version.via, selection.version.agent, myUserId)} · ${relativeTime(selection.version.createdAt)}`
      : `${whoLabel(selection.revision.savedBy, selection.revision.via, selection.revision.agent, myUserId)} · ${relativeTime(selection.revision.savedAt)}`;

  const isCurrent = selection.type === "revision" && previewRevision === currentRevision;
  const canRestoreVersion = !!version && canRestoreProject && !!projectId;
  const canRestoreThis = !isCurrent && !!item && canRestoreItem && (version ? !!versionItem : previewKind !== null);

  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      <div className="min-w-0">
        <p className="text-foreground-strong text-sm font-medium break-words">{title}</p>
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

      {previewKind && item && previewRevision !== null && currentRevision !== null ? (
        <RevisionPreview kind={previewKind} id={item.id} revision={previewRevision} current={currentRevision} />
      ) : item && version && !versionItem ? (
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
    <div role="alertdialog" aria-label="Confirm restore" className="bg-muted/60 border-border flex flex-col gap-3 rounded-lg border p-3">
      <div className="text-sm">
        <p className="text-foreground-strong">{text}</p>
        <p className="text-muted-foreground mt-1 text-xs">
          It&apos;s saved as a new change, so nothing is lost: you can come back here and undo it.
        </p>
      </div>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" className="rounded-lg" onClick={onCancel} disabled={pending}>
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
        const Icon = KIND_ICON[i.kind];
        return (
          <div key={`${i.kind}:${i.id}`} className="flex items-center gap-2 px-2 py-1.5 text-sm">
            <Icon className="text-muted-foreground size-3.5 shrink-0" />
            <span className="text-foreground min-w-0 flex-1 truncate">{i.title || "Untitled"}</span>
          </div>
        );
      })}
    </Section>
  );
}

// --- Preview with changes ----------------------------------------------------

function RevisionPreview({ kind, id, revision, current }: { kind: RevisedKind; id: string; revision: number; current: number }) {
  const [showChanges, setShowChanges] = useState(true);
  const then = useQuery({
    queryKey: historyKeys.revision(kind, id, revision),
    queryFn: () => getRevisionApi(kind, id, revision),
    staleTime: Infinity,
  });
  const now = useQuery({
    queryKey: historyKeys.revision(kind, id, current),
    queryFn: () => getRevisionApi(kind, id, current),
    enabled: current !== revision,
    staleTime: Infinity,
  });

  const ops = useMemo<DiffOp[] | null>(() => {
    if (!then.data) return null;
    const before = contentLines(kind, then.data);
    if (current === revision) return before.map((text) => ({ type: "same", text }));
    if (!now.data) return null;
    // Read as "what changed since then": lines added since are tinted, lines gone since are struck through.
    return diffLines(before, contentLines(kind, now.data));
  }, [kind, then.data, now.data, current, revision]);

  if (then.isError || now.isError)
    return <p className="text-muted-foreground text-sm">{errorText(then.error ?? now.error, "Couldn't load this version.")}</p>;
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

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 className="text-muted-foreground min-w-0 flex-1 truncate text-xs font-medium">
          {changed ? (stats.added || stats.removed ? `Since then: ${stats.added} added · ${stats.removed} removed` : "Same as now") : "As it is now"}
        </h3>
        {changed && (stats.added || stats.removed) ? (
          <div className="bg-muted flex rounded-lg p-0.5 text-xs" role="group" aria-label="Preview mode">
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
                showChanges && op.type === "added" && "bg-muted text-foreground-strong",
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
        "rounded-md px-2 py-0.5",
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

