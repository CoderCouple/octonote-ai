/**
 * History in the IDE: with a project item open, save a named version of the
 * whole project, change the note, then restore the version; the note's
 * saved content (and the open editor) go back to how they were.
 */
import { expect, test } from "../../helpers/fixtures";
import { editorGroup, expandProject, makeProject, openIde, sidebarItem } from "./_ide";

test("saves a version of the project and restores it", async ({ page, api, enter }) => {
  const { project, note } = await makeProject(api, "The original paragraph.");
  await openIde(page, enter, api.workspaceId);
  await expandProject(page, project.name);
  await sidebarItem(page, note.title).click();
  await expect(editorGroup(page).getByText("The original paragraph.")).toBeVisible();

  await page.getByRole("button", { name: "History", exact: true }).click();
  const drawer = page.getByRole("complementary", { name: "History" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText(`${project.name} · whole project`)).toBeVisible();
  await expect(drawer.getByText("No versions yet. Save one to mark a point you can come back to.")).toBeVisible();

  // Save a version.
  const message = `Before the rewrite ${Date.now().toString(36)}`;
  await expect(drawer.getByRole("button", { name: "Save version" })).toBeDisabled();
  await drawer.getByRole("textbox", { name: "Name what changed" }).fill(message);
  await drawer.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByText("Version saved")).toBeVisible();
  const row = drawer.getByRole("button", { name: new RegExp(message) });
  await expect(row).toBeVisible();
  const versions = await api.request<Array<{ id: string; message: string }>>("GET", `/projects/${project.id}/versions`);
  expect(versions.map((v) => v.message)).toContain(message);

  // Change the note after the version (as an agent would), and see it arrive.
  await api.request("PUT", `/pages/${note.id}/markdown`, { markdown: "A rewritten paragraph." });
  await expect(editorGroup(page).getByText("A rewritten paragraph.")).toBeVisible({ timeout: 15_000 });

  // Open the version and restore the whole project, through the confirm step.
  await row.click();
  await expect(drawer.getByText(message).first()).toBeVisible();
  await drawer.getByRole("button", { name: "Restore whole project" }).click();
  const confirm = drawer.getByRole("alertdialog", { name: "Confirm restore" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByText("Project restored")).toBeVisible();

  await expect
    .poll(async () => (await api.request<{ markdown: string }>("GET", `/pages/${note.id}/markdown`)).markdown, { timeout: 15_000 })
    .toContain("The original paragraph.");
  await expect(editorGroup(page).getByText("The original paragraph.")).toBeVisible({ timeout: 15_000 });
  await expect(editorGroup(page).getByText("A rewritten paragraph.")).toHaveCount(0);

  // × closes the drawer.
  await drawer.getByRole("button", { name: "Close history" }).click();
  await expect(drawer).toHaveCount(0);
});

test("cancelling the restore changes nothing", async ({ page, api, enter }) => {
  const { project, note } = await makeProject(api, "Kept as is.");
  await openIde(page, enter, api.workspaceId);
  await expandProject(page, project.name);
  await sidebarItem(page, note.title).click();
  await page.getByRole("button", { name: "History", exact: true }).click();
  const drawer = page.getByRole("complementary", { name: "History" });

  const message = `Snapshot ${Date.now().toString(36)}`;
  await drawer.getByRole("textbox", { name: "Name what changed" }).fill(message);
  await drawer.getByRole("button", { name: "Save version" }).click();
  await api.request("PUT", `/pages/${note.id}/markdown`, { markdown: "Changed afterwards." });

  await drawer.getByRole("button", { name: new RegExp(message) }).click();
  await drawer.getByRole("button", { name: "Restore whole project" }).click();
  await drawer.getByRole("alertdialog", { name: "Confirm restore" }).getByRole("button", { name: "Cancel" }).click();
  await expect(drawer.getByRole("alertdialog", { name: "Confirm restore" })).toHaveCount(0);
  await drawer.getByRole("button", { name: "Back to history" }).click();
  await expect(drawer.getByRole("button", { name: new RegExp(message) })).toBeVisible();

  expect((await api.request<{ markdown: string }>("GET", `/pages/${note.id}/markdown`)).markdown).toContain("Changed afterwards.");
});
