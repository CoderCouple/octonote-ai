"use client";

/**
 * While the IDE is open it shares the app's one top bar: the tabs take the
 * breadcrumbs' place and the focused item's tools (a stack's layout switch,
 * Make deck, Share) plus side-by-side and History sit before Terminal and
 * Ask AI. The layout renders the two slots; IdeShell and the editors portal
 * into them, so the IDE adds no rows of its own above the editors.
 */
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { WorkspaceBreadcrumbs } from "@/components/workspace-breadcrumbs";
import { useIdeMounted } from "./ide-store";

type SlotName = "tabs" | "item" | "actions" | "share";

const useSlots = create<{
  els: Partial<Record<SlotName, HTMLElement | null>>;
  set: (name: SlotName, el: HTMLElement | null) => void;
}>((set) => ({
  els: {},
  set: (name, el) =>
    set((s) => (s.els[name] === el ? s : { els: { ...s.els, [name]: el } })),
}));

/** Portals `children` into a top-bar slot (renders nothing until it exists). */
export function TopBarPortal({
  slot,
  children,
}: {
  slot: SlotName;
  children: ReactNode;
}) {
  const el = useSlots((s) => s.els[slot] ?? null);
  return el ? createPortal(children, el) : null;
}

/** The breadcrumbs, or the IDE's tabs while it's open. */
export function TopBarStart({ workspaceName }: { workspaceName: string }) {
  const mounted = useIdeMounted();
  const set = useSlots((s) => s.set);
  if (!mounted) return <WorkspaceBreadcrumbs workspaceName={workspaceName} />;
  return (
    <div
      ref={(el) => set("tabs", el)}
      className="flex h-full min-w-0 flex-1 items-center gap-1"
    />
  );
}

/** The focused item's tools, then side-by-side / History / Share; IDE only. */
export function TopBarIdeActions() {
  const mounted = useIdeMounted();
  const set = useSlots((s) => s.set);
  if (!mounted) return null;
  return (
    <>
      <div
        ref={(el) => set("item", el)}
        className="flex shrink-0 items-center gap-1 empty:hidden"
      />
      <div
        ref={(el) => set("actions", el)}
        className="flex shrink-0 items-center gap-1 empty:hidden"
      />
    </>
  );
}

/** Share for the focused item, last before Create's place; IDE only. */
export function TopBarIdeShare() {
  const mounted = useIdeMounted();
  const set = useSlots((s) => s.set);
  if (!mounted) return null;
  return (
    <div
      ref={(el) => set("share", el)}
      className="flex shrink-0 items-center gap-1 empty:hidden"
    />
  );
}

/** Create lives in the tabs' "+" while the IDE is open. */
export function HideInIde({ children }: { children: ReactNode }) {
  return useIdeMounted() ? null : <>{children}</>;
}
