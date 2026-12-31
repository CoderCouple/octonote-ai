/**
 * ⌘K in the IDE: the palette finds an item by its title and opens it as a
 * tab (⌘↵ opens it beside the current one), and offers the IDE's commands.
 */
import { expect, test } from "../../helpers/fixtures";
import { editorGroup, makeProject, openIde, tab, groupTabs } from "./_ide";

const palette = (page: import("@playwright/test").Page) =>
  page.getByRole("combobox", { name: "Search items and commands" });

test("⌘K finds an item and opens it as a tab", async ({ page, api, enter }) => {
  const { note, canvas } = await makeProject(api, "Opened from the palette.");
  await openIde(page, enter, api.workspaceId);

  await page.keyboard.press("ControlOrMeta+K");
  await expect(palette(page)).toBeFocused();
  await palette(page).fill(note.title);
  const option = page.getByRole("option", { name: new RegExp(note.title) });
  await expect(option).toBeVisible();
  await expect(option).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");

  await expect(palette(page)).toHaveCount(0);
  await expect(tab(page, note.title)).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(new RegExp(`/ide\\?open=${note.id}`));
  await expect(editorGroup(page).getByText("Opened from the palette.")).toBeVisible();

  // ⌘↵ opens the next one side by side.
  await page.keyboard.press("ControlOrMeta+K");
  await palette(page).fill(canvas.title);
  await expect(page.getByRole("option", { name: new RegExp(canvas.title) })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(tab(groupTabs(page, 2), canvas.title)).toHaveAttribute("aria-selected", "true");
  await expect(tab(groupTabs(page, 1), note.title)).toBeVisible();
});

test("the sidebar's Search row opens the same palette, with the IDE's commands", async ({ page, api, enter }) => {
  await openIde(page, enter, api.workspaceId);
  await page.getByRole("button", { name: /^Search/ }).first().click();
  await expect(palette(page)).toBeVisible();
  await palette(page).fill("terminal");
  await page.getByRole("option", { name: "Open the terminal" }).click();
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Terminal", exact: true })).toBeVisible();
});

test("a search that matches nothing says so, and Escape closes", async ({ page, api, enter }) => {
  await openIde(page, enter, api.workspaceId);
  await page.keyboard.press("ControlOrMeta+K");
  await palette(page).fill(`no such item ${Date.now()}`);
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(0);
});
