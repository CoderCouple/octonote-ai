import { ProjectView } from "@/features/projects";
import { getProjectApi } from "@/features/projects/api/projects-api";
import { loadOrGate } from "@/lib/load-or-gate";
import { BackLink } from "../../_components/back-link";
import { NoAccess } from "../../_components/no-access";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const res = await loadOrGate(() => getProjectApi(id), `/project/${id}`);
  if (!res.ok) return <NoAccess />;
  return (
    <ProjectView
      contents={res.data}
      myRole={res.data.project.myRole ?? "viewer"}
      leading={<BackLink href="/workspace/projects" signedIn={res.signedIn} />}
    />
  );
}
