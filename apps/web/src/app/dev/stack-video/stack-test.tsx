"use client";

import { BlockNoteEditor } from "@blocknote/core";
import { useEffect, useState } from "react";
import { FrameCounter } from "../note-video/editor";
import { octoBlockNoteSchema } from "@/features/notes/lib/blocknote-schema";
import { markdownToBlocks } from "@/features/notes/lib/markdown-import";
import { StackSplitView } from "@/features/stacks";
import { TooltipProvider } from "@/components/ui/tooltip";

export function StackTest({ markdown }: { markdown: string }) {
  const [blocks, setBlocks] = useState<unknown[] | null>(null);
  useEffect(() => {
    const editor = BlockNoteEditor.create({ schema: octoBlockNoteSchema });
    setBlocks(markdownToBlocks(editor as never, markdown));
  }, [markdown]);
  if (!blocks) return null;
  const now = new Date().toISOString();
  const note = { id: "pag_dev", title: "ch21 test", document: { blocks }, workspaceId: "wsp_dev", linkAccess: "none", linkRole: "viewer", createdAt: now, updatedAt: now };
  const stack = { id: "prj_dev", name: "ch21 test", noteId: "pag_dev", canvasId: null, projectId: null, settings: { defaultView: "notes" }, myRole: "owner", createdAt: now, updatedAt: now };
  return (
    <TooltipProvider>
    <div className="h-svh w-screen overflow-hidden">
      <FrameCounter />
      <StackSplitView stack={stack as never} note={note as never} canvas={null} myRole="owner" initialView="notes" />
    </div>
    </TooltipProvider>
  );
}
