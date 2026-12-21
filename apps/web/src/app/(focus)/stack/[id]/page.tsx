import { WorkspaceBadgeSetting } from "@/features/billing";
import { getCanvasApi } from "@/features/canvas/api/canvases-api";
import { getNoteApi } from "@/features/notes/api/notes-api";
import { StackSplitView } from "@/features/stacks";
import { getStackApi } from "@/features/stacks/api/stacks-api";
import { commentAuthor, loadOrGate } from "@/lib/load-or-gate";
import { BackLink } from "../../_components/back-link";
import { NoAccess } from "../../_components/no-access";

const VIEWS = new Set(["notes", "canvas", "split"]);

export default async function StackPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const { id } = await params;
  const { view } = await searchParams;
  const res = await loadOrGate(() => getStackApi(id), `/stack/${id}`);
  if (!res.ok) return <NoAccess />;
  const stack = res.data;
  // Access to the stack implies access to its pair (they inherit from it).
  const [note, canvas, user] = await Promise.all([
    stack.noteId ? getNoteApi(stack.noteId).catch(() => null) : null,
    stack.canvasId ? getCanvasApi(stack.canvasId).catch(() => null) : null,
    commentAuthor(res.signedIn),
  ]);
  const back = stack.projectId ? `/project/${stack.projectId}` : "/workspace/stacks";
  return (
    <>
      <StackSplitView
        stack={stack}
        note={note}
        canvas={canvas}
        myRole={stack.myRole ?? "viewer"}
        initialView={view && VIEWS.has(view) ? (view as "notes" | "canvas" | "split") : undefined}
        leading={<BackLink href={back} signedIn={res.signedIn} />}
        user={user}
      />
      <WorkspaceBadgeSetting workspaceId={res.signedIn ? stack.workspaceId : null} />
    </>
  );
}
