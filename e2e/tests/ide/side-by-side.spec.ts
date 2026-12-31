/**
 * Two editor groups side by side: "Open side by side" moves the active tab
 * into a second group, each group keeps its own tabs, the divider resizes
 * them, and closing the last tab of a group folds back to one editor.
 */
import { expect, test } from "../../helpers/fixtures";
import { editorGroup, expandProject, makeProject, openIde, sidebarItem, tab, groupTabs } from "./_ide";

test("opens a tab side by side and folds back when its group empties", async ({ page, api, enter }) => {
  const { project, note, canvas } = await makeProject(api, "Left-hand words.");
  await openIde(page, enter, api.workspaceId);
  await expandProject(page, project.name);
  await sidebarItem(page, note.title).click();
  await sidebarItem(page, canvas.title).click();
  await expect(tab(page, canvas.title)).toHaveAttribute("aria-selected", "true");

  await page.getByRole("button", { name: "Open side by side", exact: true }).click();
  const left = editorGroup(page, 1);
  const right = editorGroup(page, 2);
  const leftTabs = groupTabs(page, 1);
  const rightTabs = groupTabs(page, 2);
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();
  // The canvas moved: an item is open in one group at most.
  await expect(tab(leftTabs, note.title)).toHaveAttribute("aria-selected", "true");
  await expect(tab(rightTabs, canvas.title)).toHaveAttribute("aria-selected", "true");
  await expect(leftTabs.getByRole("tab")).toHaveCount(1);
  await expect(rightTabs.getByRole("tab")).toHaveCount(1);
  await expect(left.getByText("Left-hand words.")).toBeVisible();

  // Both groups are on screen at once, next to each other.
  const a = await left.boundingBox();
  const b = await right.boundingBox();
  expect(a && b && a.x + a.width <= b.x + 2).toBeTruthy();

  // The divider shares the width; arrow keys move it.
  const divider = page.getByRole("separator", { name: "Resize editor groups" });
  await expect(divider).toHaveAttribute("aria-valuenow", "50");
  await divider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "55");

  // From the right-hand group the same button sends the tab back.
  await tab(rightTabs, canvas.title).click();
  await expect(page.getByRole("button", { name: "Move to the other side", exact: true })).toBeVisible();

  // Closing the right group's only tab leaves one editor.
  await rightTabs.getByRole("button", { name: `Close ${canvas.title}`, exact: true }).click();
  await expect(editorGroup(page)).toBeVisible();
  await expect(page.getByRole("separator", { name: "Resize editor groups" })).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(1);
});

test("alt-click in the sidebar opens an item beside the current one", async ({ page, api, enter }) => {
  const { project, note, canvas } = await makeProject(api);
  await openIde(page, enter, api.workspaceId);
  await expandProject(page, project.name);
  await sidebarItem(page, note.title).click();
  await sidebarItem(page, canvas.title).click({ modifiers: ["Alt"] });

  await expect(tab(groupTabs(page, 1), note.title)).toHaveAttribute("aria-selected", "true");
  await expect(tab(groupTabs(page, 2), canvas.title)).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(new RegExp(`open=${canvas.id}`));

  // Focus follows a click into the other group (and ?open= with it).
  await tab(groupTabs(page, 1), note.title).click();
  await expect(page).toHaveURL(new RegExp(`open=${note.id}`));
});
