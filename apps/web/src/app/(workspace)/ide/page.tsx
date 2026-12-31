import type { Metadata } from "next";
import { IdeWorkbench } from "@/features/ide";
import { commentAuthor } from "@/lib/load-or-gate";
import { activeWorkspaceId } from "../_lib";

export const metadata: Metadata = { title: "IDE" };

/**
 * The IDE view (opt-in): items open as tabs, one or two side by side, with
 * the sidebar as the file tree. The other pages work as before.
 */
export default async function IdePage() {
  const [workspaceId, user] = await Promise.all([
    activeWorkspaceId(),
    commentAuthor(true),
  ]);
  if (!workspaceId) return null;
  // The layout's scroll area has no fixed height; the IDE fills the screen under the 48px top bar.
  return (
    <div className="h-[calc(100svh-3rem)] min-h-0 overflow-hidden">
      <IdeWorkbench workspaceId={workspaceId} user={user} />
    </div>
  );
}
