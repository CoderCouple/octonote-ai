"use client";

import { toDeckDocument } from "@octonote/slides";
import { useMemo } from "react";
import { MadeWithBadge } from "@/components/made-with-badge";
import { isDarkTheme } from "../lib/renderers";
import { CanvasReferenceContext } from "@/features/notes/blocks/canvas-reference-context";
import { publicCanvasResolver } from "@/features/public/lib/public-canvas-resolver";
import { DeckPlayer } from "./deck-player";

/** A published presentation inside someone else's page (an iframe): the slides and the controls, nothing else. */
export function EmbeddedDeck({ slug, document, start }: { slug: string; title: string; document: unknown; start: number; href: string }) {
  const deck = useMemo(() => toDeckDocument(document), [document]);
  const resolver = useMemo(() => publicCanvasResolver(slug), [slug]);
  return (
    <CanvasReferenceContext.Provider value={resolver}>
      <div className="flex h-svh flex-col gap-2 p-2">
        <DeckPlayer
          deck={deck}
          start={start}
          fit="contain"
          className="min-h-0 flex-1"
          overlay={<MadeWithBadge position="absolute" tone={isDarkTheme(deck.theme) ? "dark" : "light"} />}
        />
      </div>
    </CanvasReferenceContext.Provider>
  );
}
