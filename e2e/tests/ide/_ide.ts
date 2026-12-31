/**
 * Shared steps for the IDE view (/ide): a project with a note and a canvas
 * in it (the IDE's sidebar is the project tree, so items need a project to
 * show there), opening /ide with no remembered tabs, and the locators the
 * specs share. Everything is made through `api`, so the fixture deletes it.
 */
import type { Page } from "@playwright/test";
import type { Api } from "../../helpers/api";
import { e2eTitle, expect } from "../../helpers/fixtures";

export interface IdeProject {
  project: { id: string; name: string };
  note: { id: string; title: string };
  canvas: { id: string; title: string };
}

/** A project holding one note (with `markdown`) and one canvas. */
export async function makeProject(api: Api, markdown = "A paragraph in the IDE."): Promise<IdeProject> {
  const name = e2eTitle("ide project");
  const project = await api.request<{ id: string; name: string }>("POST", `/workspaces/${api.workspaceId}/projects`, { name });
  api.track("notebook", project.id);
  const note = await api.request<{ id: string; title: string }>("POST", `/workspaces/${api.workspaceId}/pages`, {
    title: e2eTitle("ide note"),
    projectId: project.id,
    markdown,
  });
  api.track("page", note.id);
  const canvas = await api.request<{ id: string; title: string }>("POST", `/workspaces/${api.workspaceId}/canvases`, {
    title: e2eTitle("ide canvas"),
    projectId: project.id,
  });
  api.track("canvas", canvas.id);
  return { project: { id: project.id, name: project.name ?? name }, note, canvas };
}

/**
 * Opens /ide signed in, with this workspace's remembered tabs forgotten
 * first (once per browser context, so a reload inside a test still restores).
 */
export async function openIde(page: Page, enter: (path: string) => Promise<Page>, workspaceId: string): Promise<void> {
  await page.addInitScript((ws) => {
    try {
      if (sessionStorage.getItem("e2e-ide-cleared")) return;
      localStorage.removeItem(`octonote:ide:${ws}`);
      sessionStorage.setItem("e2e-ide-cleared", "1");
    } catch {
      // Storage blocked: the IDE starts empty anyway.
    }
  }, workspaceId);
  await enter("/ide");
  await expect(page.getByText("Open something from the sidebar or press")).toBeVisible();
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Expands the project in the sidebar's tree (it may already be open). */
export async function expandProject(page: Page, name: string): Promise<void> {
  const row = page.getByRole("button", { name: new RegExp(`^${escape(name)}`) });
  await expect(row).toBeVisible();
  if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
}

/** An item's row in the sidebar tree (a link; in the IDE a click opens it as a tab). */
export const sidebarItem = (page: Page, title: string) => page.getByRole("link", { name: title, exact: true });

/** A tab, anywhere (or inside one editor group). */
export const tab = (scope: Page | ReturnType<Page["locator"]>, title: string) =>
  scope.getByRole("tab", { name: title, exact: true });

/** The single editor, or one of two groups side by side (1-based). */
export const editorGroup = (page: Page, n?: 1 | 2) =>
  page.getByRole("region", { name: n ? `Editor group ${n}` : "Editor", exact: true });

/** One group's tabs, which live in the app's top bar (1-based; none = the only group). */
export const groupTabs = (page: Page, n?: 1 | 2) =>
  page.getByRole("tablist", { name: n ? `Open items, group ${n}` : "Open items", exact: true });
