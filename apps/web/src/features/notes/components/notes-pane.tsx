"use client";

import { Code2, FileText } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { EditableTitle } from "@/components/editable-title";
import { FocusHeader } from "@/components/focus-header";
import { NoteTitle } from "./note-title";
import { startsWithTitleHeading } from "../lib/derive-published-meta";
import { SaveIndicator, type SaveState } from "@/components/save-indicator";
import { Toggle } from "@/components/ui/toggle";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  can,
  PublishedViaBadge,
  ShareDialog,
  type AccessRole,
} from "@/features/sharing";
import { MakeDeckButton } from "@/features/decks";
import { updateNoteClientApi } from "../api/notes-client-api";
import { TypographyPicker } from "../typography/typography-picker";
import { useNoteTypography } from "../typography/use-note-typography";
import type { Page } from "../types";
import { NotesEditor, type NotesEditorApi } from "./notes-editor";

interface NotesPaneProps {
  note: Page;
  myRole: AccessRole;
  /** Inside a stack the stack header owns sharing; hide the per-note share button. */
  showShare?: boolean;
  /** Rendered before the title (e.g. a back link on the focus route). */
  leading?: React.ReactNode;
  /** Called after a rename is saved (the IDE's tab follows it). */
  onRename?: (title: string) => void;
  /**
   * Skip the big title in the page (a stack's note: the pane bar already
   * names it). It is also skipped when the note opens with its own H1.
   */
  hideDocumentTitle?: boolean;
}

export function NotesPane({
  note,
  myRole,
  showShare = true,
  leading,
  onRename,
  hideDocumentTitle = false,
}: NotesPaneProps) {
  const editable = can.edit(myRole);
  const [raw, setRaw] = useState(false);
  const [title, setTitle] = useState(note.title);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const editorApi = useRef<NotesEditorApi | null>(null);
  const onEditorReady = useCallback((api: NotesEditorApi) => {
    editorApi.current = api;
  }, []);
  const { style: typographyStyle } = useNoteTypography();
  // Decided once from the loaded note, so typing a heading doesn't make the title jump.
  const [skipTitle] = useState(
    () => hideDocumentTitle || startsWithTitleHeading(note.document),
  );

  async function rename(next: string) {
    const prev = title;
    setTitle(next);
    try {
      await updateNoteClientApi(note.id, { title: next });
      onRename?.(next);
    } catch (err) {
      setTitle(prev);
      toast.error(err instanceof Error ? err.message : "Couldn't rename.");
    }
  }

  return (
    <div className="flex h-full flex-col">
      <FocusHeader
        leading={leading}
        icon={FileText}
        title={
          <>
            {editable ? (
              <EditableTitle
                value={title}
                onSave={rename}
                placeholder="Untitled note"
              />
            ) : (
              <span className="truncate text-sm font-medium">
                {title || "Untitled note"}
              </span>
            )}
            {editable ? null : (
              <span className="text-muted-foreground shrink-0 rounded-full border px-2 py-0.5 text-2xs">
                View only
              </span>
            )}
          </>
        }
      >
        <SaveIndicator state={saveState} />
        <PublishedViaBadge kind="page" id={note.id} />
        <TypographyPicker />
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              pressed={raw}
              onPressedChange={setRaw}
              size="sm"
              aria-label={raw ? "Show editor" : "Show markdown"}
              className="size-8 p-0"
            >
              {raw ? (
                <FileText className="size-3.5" />
              ) : (
                <Code2 className="size-3.5" />
              )}
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>
            {raw ? "Back to the editor" : "View as markdown"}
          </TooltipContent>
        </Tooltip>
        {showShare && editable ? (
          <MakeDeckButton
            kind="page"
            id={note.id}
            title={title}
            workspaceId={note.workspaceId}
            projectId={note.projectId}
          />
        ) : null}
        {showShare ? (
          <ShareDialog
            kind="page"
            id={note.id}
            title={title}
            myRole={myRole}
            initialLinkAccess={note.linkAccess}
            initialLinkRole={note.linkRole}
          />
        ) : null}
      </FocusHeader>
      {/* Full-width scroll area; the reading column is centred inside it (see globals.css). */}
      <div
        className="reader-typography min-h-0 flex-1"
        style={{ ...typographyStyle, maxWidth: "none" }}
      >
        <NotesEditor
          pageId={note.id}
          initialContent={note.document}
          initialRevision={note.revision}
          workspaceId={note.workspaceId}
          readOnly={!editable}
          view={raw ? "raw" : "edit"}
          onSaveStateChange={setSaveState}
          onEditorReady={onEditorReady}
          header={
            skipTitle ? (
              <div aria-hidden className="pt-12" />
            ) : (
              <div className="mx-auto max-w-[calc(var(--reader-content-width)+108px)] px-[54px] pt-12 pb-6">
                <NoteTitle
                  value={title}
                  editable={editable}
                  onChange={setTitle}
                  onPasteBody={(markdown) =>
                    editorApi.current?.insertMarkdownAtStart(markdown)
                  }
                  onSave={async (next) => {
                    setTitle(next);
                    try {
                      await updateNoteClientApi(note.id, { title: next });
                      onRename?.(next);
                    } catch (err) {
                      toast.error(
                        err instanceof Error ? err.message : "Couldn't rename.",
                      );
                    }
                  }}
                />
              </div>
            )
          }
        />
      </div>
    </div>
  );
}
