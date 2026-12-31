"use client";

/**
 * A stack: its note and canvas side by side, or either one alone.
 * The chosen view persists as the stack's `settings.defaultView`.
 */
import { Columns2, FileText, LayoutGrid, Rows2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EditableTitle } from "@/components/editable-title";
import { MakeDeckButton } from "@/features/decks";
import { FocusHeader } from "@/components/focus-header";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { CommentAuthor } from "@octonote/octodraw";
import { CanvasPane, type Canvas } from "@/features/canvas";
import { NotesPane, type Page } from "@/features/notes";
import {
  can,
  PublishedViaBadge,
  ShareDialog,
  type AccessRole,
} from "@/features/sharing";
import { updateStackClientApi } from "../api/stacks-client-api";
import type { Stack, StackView } from "../types";

interface StackSplitViewProps {
  stack: Stack;
  note: Page | null;
  canvas: Canvas | null;
  myRole: AccessRole;
  /** `?view=` from the URL wins over the saved default (e.g. links from canvas-reference blocks). */
  initialView?: StackView;
  leading?: React.ReactNode;
  /** The signed-in person (canvas comment author); null when signed out. */
  user?: CommentAuthor | null;
  /** Called after a rename is saved (the IDE's tab follows it). */
  onRename?: (title: string) => void;
  /**
   * The IDE has one top bar: given this, the stack draws no header and hands
   * its tools (layout switch, Make deck, badge) and Share to it instead.
   */
  chrome?: (tools: React.ReactNode, share: React.ReactNode) => React.ReactNode;
}

export function StackSplitView({
  stack,
  note,
  canvas,
  myRole,
  initialView,
  leading,
  user,
  onRename,
  chrome,
}: StackSplitViewProps) {
  const editable = can.edit(myRole);
  const [view, setView] = useState<StackView>(
    initialView ?? stack.settings.defaultView ?? "split",
  );
  const [name, setName] = useState(stack.name);

  function changeView(next: StackView) {
    setView(next);
    if (!editable) return;
    void updateStackClientApi(stack.id, {
      settings: { ...stack.settings, defaultView: next },
    }).catch(() => undefined);
  }

  async function rename(next: string) {
    const prev = name;
    setName(next);
    try {
      await updateStackClientApi(stack.id, { name: next });
      onRename?.(next);
    } catch (err) {
      setName(prev);
      toast.error(err instanceof Error ? err.message : "Couldn't rename.");
    }
  }

  const layoutSwitch = (
    <ToggleGroup
      type="single"
      size="sm"
      variant="outline"
      value={view}
      onValueChange={(v) => v && changeView(v as StackView)}
      aria-label="Layout"
    >
      <ToggleGroupItem value="notes" aria-label="Note only">
        <FileText className="size-3.5" />
      </ToggleGroupItem>
      <ToggleGroupItem value="split" aria-label="Note and canvas together">
        {/* Phones held upright stack the panes, so the icon follows. */}
        <Columns2 className="size-3.5 max-md:portrait:hidden" />
        <Rows2 className="hidden size-3.5 max-md:portrait:block" />
      </ToggleGroupItem>
      <ToggleGroupItem value="canvas" aria-label="Canvas only">
        <LayoutGrid className="size-3.5" />
      </ToggleGroupItem>
    </ToggleGroup>
  );
  const tools = (
    <>
      {chrome ? layoutSwitch : null}
      {editable ? (
        <MakeDeckButton
          kind="stack"
          id={stack.id}
          title={name}
          workspaceId={stack.workspaceId}
          projectId={stack.projectId}
        />
      ) : null}
      <PublishedViaBadge kind="stack" id={stack.id} />
    </>
  );
  const share = (
    <ShareDialog
      kind="stack"
      id={stack.id}
      title={name}
      myRole={myRole}
      initialLinkAccess={stack.linkAccess}
      initialLinkRole={stack.linkRole}
    />
  );

  const showNote = view === "notes" || view === "split";
  const showCanvas = view === "canvas" || view === "split";

  return (
    <div className="flex h-full flex-col">
      {chrome ? (
        chrome(tools, share)
      ) : (
        <FocusHeader
          leading={leading}
          icon={Columns2}
          title={
            editable ? (
              <EditableTitle
                value={name}
                onSave={rename}
                placeholder="Untitled stack"
              />
            ) : (
              <span className="truncate text-sm font-medium">{name}</span>
            )
          }
          center={layoutSwitch}
        >
          {tools}
          {share}
        </FocusHeader>
      )}
      {/* Panes stay mounted across layout changes so the canvas and BlockNote don't reload.
          Split is side by side, except on a phone held upright (narrow + portrait),
          where the panes stack: note on top, canvas below. */}
      <div className="flex flex-1 overflow-hidden max-md:portrait:flex-col">
        <div
          className={
            showNote
              ? showCanvas
                ? "min-h-0 min-w-0 w-1/2 border-r max-md:portrait:h-1/2 max-md:portrait:w-full max-md:portrait:border-r-0 max-md:portrait:border-b"
                : "min-h-0 min-w-0 flex-1"
              : "hidden"
          }
        >
          {note ? (
            <NotesPane
              note={note}
              myRole={myRole}
              showShare={false}
              hideDocumentTitle
            />
          ) : (
            <Missing label="This stack's note was removed." />
          )}
        </div>
        <div
          className={
            showCanvas
              ? showNote
                ? "min-h-0 min-w-0 w-1/2 max-md:portrait:h-1/2 max-md:portrait:w-full"
                : "min-h-0 min-w-0 flex-1"
              : "hidden"
          }
        >
          {canvas ? (
            <CanvasPane
              canvas={canvas}
              myRole={myRole}
              showShare={false}
              user={user}
            />
          ) : (
            <Missing label="This stack's canvas was removed." />
          )}
        </div>
      </div>
    </div>
  );
}

function Missing({ label }: { label: string }) {
  return (
    <div className="text-muted-foreground grid h-full place-items-center p-6 text-sm">
      {label}
    </div>
  );
}
