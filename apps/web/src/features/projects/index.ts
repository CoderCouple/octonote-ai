// Client-safe barrel. Server fetchers live in ./api/projects-api (server-only).
export { ProjectView } from "./components/project-view";
export {
  createProjectClientApi,
  deleteProjectClientApi,
  listProjectsClientApi,
  updateProjectClientApi,
} from "./api/projects-client-api";
export { projectKeys } from "./constants";
export type { Project, ProjectContents } from "./types";
