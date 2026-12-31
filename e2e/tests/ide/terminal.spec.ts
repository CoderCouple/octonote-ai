/**
 * The IDE's terminal panel with no computers connected: the top bar's
 * Terminal button (and Ctrl+`) slide it up, it explains `octonote connect`,
 * offers no session starters, and hides again. The hosts list is stubbed to
 * empty so the spec doesn't depend on anyone running `octonote connect`.
 */
import { expect, test } from "../../helpers/fixtures";
import { openIde } from "./_ide";

test.beforeEach(async ({ page }) => {
  await page.route(/\/terminal\/hosts(\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ hosts: [] }) }),
  );
});

test("the terminal panel explains how to connect a computer", async ({ page, api, enter }) => {
  await openIde(page, enter, api.workspaceId);
  const panel = page.getByRole("region", { name: "Terminal", exact: true });
  await expect(panel).toHaveCount(0);

  const button = page.getByRole("button", { name: "Terminal", exact: true });
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(panel).toBeVisible();

  await expect(panel.getByText("Open terminals on your own computer")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Copy octonote connect" })).toBeVisible();
  await expect(panel.getByText("npm i -g @octonote/cli")).toBeVisible();
  // No computer to run on: the picker is off and there's nothing to start.
  const picker = panel.getByRole("combobox");
  await expect(picker).toBeDisabled();
  await expect(picker).toContainText("No computers");
  for (const label of ["Claude", "Codex", "Gemini", "Shell"])
    await expect(panel.getByRole("button", { name: label, exact: true })).toHaveCount(0);

  await panel.getByRole("button", { name: "Hide terminal" }).click();
  await expect(panel).toHaveCount(0);
  await expect(button).toHaveAttribute("aria-pressed", "false");
});

test("Ctrl+` toggles the terminal", async ({ page, api, enter }) => {
  await openIde(page, enter, api.workspaceId);
  const panel = page.getByRole("region", { name: "Terminal", exact: true });
  await page.keyboard.press("Control+Backquote");
  await expect(panel).toBeVisible();
  await expect(panel.getByText("Open terminals on your own computer")).toBeVisible();
  await page.keyboard.press("Control+Backquote");
  await expect(panel).toHaveCount(0);
});

test("the Terminal button is only in the top bar while the IDE is open", async ({ page, enter }) => {
  await enter("/workspace/home");
  await expect(page.getByRole("button", { name: "Terminal", exact: true })).toHaveCount(0);
});
