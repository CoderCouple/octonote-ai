"use client";

import { Presentation } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { DeckSourceRef } from "../lib/load-source";

// The dialog (and the slides library) loads only when someone opens it.
const MakeDeckDialog = dynamic(() => import("./make-deck-dialog").then((m) => m.MakeDeckDialog), { ssr: false });

/** The header button on notes, stacks and projects: "Make deck". */
export function MakeDeckButton({
  kind,
  id,
  title,
  workspaceId,
  projectId,
}: DeckSourceRef & { workspaceId: string; projectId?: string | null }) {
  const [open, setOpen] = useState(false);
  const source = useMemo(() => ({ kind, id, title }), [kind, id, title]);
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="sm" className="size-8 p-0" aria-label="Make deck" onClick={() => setOpen(true)}>
            <Presentation className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Make deck — turn this into slides you can present</TooltipContent>
      </Tooltip>
      {open ? <MakeDeckDialog open={open} onOpenChange={setOpen} source={source} workspaceId={workspaceId} projectId={projectId} /> : null}
    </>
  );
}
