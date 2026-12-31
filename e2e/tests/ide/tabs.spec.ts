/**
 * IDE tabs: /ide opens empty, items open from the sidebar's project tree as
 * tabs, the active tab follows clicks (and ?open=), and closing tabs moves
 * the selection to a neighbour until the empty state comes back.
 */
import { expect, test } from "../../helpers/fixtures";
import { editorGroup, expandProject, makeProject, openIde, sidebarItem, tab } from "./_ide";

test("opens two items from the sidebar as tabs and switches between them", async ({ page, api, enter }) => {
  const { project, note, canvas } = await makeProject(api, "Words only the note has.");
  await openIde(page, enter, api.workspaceId);
  await expandProject(page, project.name);

  await sidebarItem(page, note.title).click();
  await expect(tab(page, note.title)).toHaveAttribute("aria-selected", "true");
  // A click in the IDE opens a tab; it doesn't navigate away.
  await expect(page).toHaveURL(new RegExp(`/ide\\?open=${note.id}`));
  await expect(editorGroup(page).getByText("Words only the note has.")).toBeVisible();

  await sidebarItem(page, canvas.title).click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect(tab(page, canvas.title)).toHaveAttribute("aria-selected", "true");
  await expect(tab(page, note.title)).toHaveAttribute("aria-selected", "false");
  await expect(page).toHaveURL(new RegExp(`open=${canvas.id}`));
  await expect(page.getByText("Words only the note has.")).toHaveCount(0);

  // Back to the note.
  await tab(page, note.title).click();
  await expect(tab(page, note.title)).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(new RegExp(`open=${note.id}`));
  await expect(editorGroup(page).getByText("Words only the note has.")).toBeVisible();

  // Opening an item that's already open focuses its tab instead of adding another.
  await sidebarItem(page, canvas.title).click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect(tab(page, canvas.title)).toHaveAttribute("aria-selected", "true");
});

test("closing tabs selects a neighbour, then shows the empty state", async ({ page, api, enter }) => {
  const { project, note, canvas } = await makeProject(api);
  await openIde(page, enter, api.workspaceId);
  await expandProject(page, project.name);
  await sidebarItem(page, note.title).click();
  await sidebarItem(page, canvas.title).click();
  await expect(page.getByRole("tab")).toHaveCount(2);

  // Closing the active canvas tab leaves the note active.
  await page.getByRole("button", { name: `Close ${canvas.title}`, exact: true }).click();
  await expect(page.getByRole("tab")).toHaveCount(1);
  await expect(tab(page, note.title)).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(new RegExp(`open=${note.id}`));

  // Delete on the focused tab closes it too.
  await tab(page, note.title).focus();
  await page.keyboard.press("Delete");
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.getByText("Open something from the sidebar or press")).toBeVisible();
  await expect(page).not.toHaveURL(/open=/);
});

test("the tabs come back after a reload", async ({ page, api, enter }) => {
  const { project, note, canvas } = await makeProject(api);
  await openIde(page, enter, api.workspaceId);
  await expandProject(page, project.name);
  await sidebarItem(page, note.title).click();
  await sidebarItem(page, canvas.title).click();
  await tab(page, note.title).click();
  await expect(page).toHaveURL(new RegExp(`open=${note.id}`));

  await page.reload();
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect(tab(page, note.title)).toHaveAttribute("aria-selected", "true");
  await expect(tab(page, canvas.title)).toBeVisible();
});
