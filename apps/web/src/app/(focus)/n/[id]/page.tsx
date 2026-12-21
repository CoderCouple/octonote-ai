import { WorkspaceBadgeSetting } from "@/features/billing";
import { NotesPane } from "@/features/notes";
import { getNoteApi } from "@/features/notes/api/notes-api";
import { loadOrGate } from "@/lib/load-or-gate";
import { BackLink } from "../../_components/back-link";
import { NoAccess } from "../../_components/no-access";

export default async function NotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const res = await loadOrGate(() => getNoteApi(id), `/n/${id}`);
  if (!res.ok) return <NoAccess />;
  const note = res.data;
  // A stack's note opens inside its stack.
  const back = note.stackId ? `/stack/${note.stackId}` : note.projectId ? `/project/${note.projectId}` : "/workspace/notes";
  return (
    <>
      <NotesPane
        note={note}
        myRole={note.myRole ?? "viewer"}
        leading={<BackLink key="back" href={back} signedIn={res.signedIn} />}
      />
      <WorkspaceBadgeSetting workspaceId={res.signedIn ? note.workspaceId : null} />
    </>
  );
}
