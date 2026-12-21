// Client-safe barrel. Server fetchers live in ./lib/fetch-public (server-only).
export { PublicPage } from "./components/public-page";
export { publicKindFromUrl, publicTitle } from "./types";
export type { PublicKind, PublicView } from "./types";
export type { ProjectContext } from "./components/project-nav";
