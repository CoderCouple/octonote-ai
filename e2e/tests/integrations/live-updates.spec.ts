/**
 * Live updates in the browser: a note open in the editor shows an agent's
 * change (made through the CLI's token) without a reload, and a change that
 * lands while the person is typing asks before anything is overwritten.
 */
import { API_URL } from "../../helpers/env";
import { e2eTitle, expect, test } from "../../helpers/fixtures";

const SHOTS = process.env.E2E_SHOTS_DIR;

const madeTokens: { accessToken: string; id: string }[] = [];
test.afterEach(async () => {
  for (const t of madeTokens.splice(0))
    await fetch(`${API_URL}/me/cli-tokens/${t.id}`, { method: "DELETE", headers: { authorization: `Bearer ${t.accessToken}` } });
});

/** A CLI token for the dev user, like `octonote login` makes (revoked after the test). */
async function cliToken(accessToken: string): Promise<{ token: string; id: string }> {
  const res = await fetch(`${API_URL}/me/cli-tokens`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ name: "e2e live updates" }),
  });
  const body = (await res.json()) as { result: { plaintext: string; token?: { id: string }; id?: string } };
  const id = body.result.token?.id ?? body.result.id ?? "";
  madeTokens.push({ accessToken, id });
  return { token: body.result.plaintext, id };
}

/** What `octonote note push` sends from inside Claude Code. */
async function agentPush(token: string, id: string, markdown: string, baseRevision?: number) {
  const res = await fetch(`${API_URL}/pages/${id}/markdown`, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-octonote-agent": "claude-code" },
    body: JSON.stringify({ markdown, ...(baseRevision ? { baseRevision } : {}) }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test("an agent's edit shows up in the open note, with Undo", async ({ page, api, enter, session }) => {
  const note = await api.createNote(e2eTitle("live"), { markdown: "First line from you." });
  const { token } = await cliToken(session.accessToken);
  await enter(`/n/${note.id}`);
  await expect(page.getByText("First line from you.")).toBeVisible();

  const pushed = await agentPush(token, note.id, "First line from you.\n\nA worked example, added by Claude.");
  expect(pushed.status).toBe(200);

  await expect(page.getByText("A worked example, added by Claude.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/Updated by .* via Claude Code/)).toBeVisible();
  if (SHOTS) {
    await page.waitForTimeout(600); // the toast slides in
    await page.screenshot({ path: `${SHOTS}/1-agent-edit-live.png` });
  }

  // The editor saves nothing back on its own.
  await page.waitForTimeout(2500);
  const after = await api.request<{ markdown: string; revision: number }>("GET", `/pages/${note.id}/markdown`);
  expect(after.markdown).toContain("added by Claude");
  expect(after.revision).toBe((pushed.body.result as { revision: number }).revision);

  // Undo puts the old text back, as a normal save.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("A worked example, added by Claude.")).toHaveCount(0);
  await expect
    .poll(async () => (await api.request<{ markdown: string }>("GET", `/pages/${note.id}/markdown`)).markdown, { timeout: 10_000 })
    .not.toContain("added by Claude");
});

test("a change that lands while you type asks first, and Keep mine wins", async ({ page, api, enter, session }) => {
  const note = await api.createNote(e2eTitle("conflict"), { markdown: "Shared paragraph." });
  const { token } = await cliToken(session.accessToken);
  await enter(`/n/${note.id}`);
  const paragraph = page.getByText("Shared paragraph.");
  await expect(paragraph).toBeVisible();

  // Typing (not yet saved: the debounce is 1.2 s) while the agent pushes.
  await paragraph.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" My edit.");
  const pushed = await agentPush(token, note.id, "The agent rewrote this.");
  expect(pushed.status).toBe(200);

  const bar = page.getByRole("alert").filter({ hasText: "changed this note while you were editing" });
  await expect(bar).toBeVisible({ timeout: 15_000 });
  await expect(bar).toContainText("via Claude Code");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/2-conflict.png` });
  // Nothing was overwritten while waiting.
  expect((await api.request<{ markdown: string }>("GET", `/pages/${note.id}/markdown`)).markdown).toContain("The agent rewrote this.");

  await bar.getByRole("button", { name: "Keep mine" }).click();
  await expect(bar).toHaveCount(0);
  await expect
    .poll(async () => (await api.request<{ markdown: string }>("GET", `/pages/${note.id}/markdown`)).markdown, { timeout: 10_000 })
    .toContain("My edit.");
});

test("the CLI's push is refused when the note changed since it was pulled", async ({ api, session }) => {
  const note = await api.createNote(e2eTitle("stale push"), { markdown: "v1" });
  const { token } = await cliToken(session.accessToken);
  const pulled = await api.request<{ revision: number }>("GET", `/pages/${note.id}/markdown`);
  await api.request("PATCH", `/pages/${note.id}`, { document: { blocks: [] }, contentMd: "" });
  const stale = await agentPush(token, note.id, "from an old pull", pulled.revision);
  expect(stale.status).toBe(409);
  expect(stale.body.errorCode).toBe("STALE_REVISION");
});

test("an agent's change to an open canvas shows up too", async ({ page, api, enter, session }) => {
  const { CanvasUi, docOf, rect } = await import("../../helpers/canvas");
  const c = await api.createCanvas(e2eTitle("live canvas"));
  await api.updateCanvas(c.id, { document: docOf([rect("a", 0, 0, { text: "Mine" })]) });
  const { token } = await cliToken(session.accessToken);
  await enter(`/c/${c.id}`);
  const ui = await new CanvasUi(page).ready({ items: 1 });

  const res = await fetch(`${API_URL}/canvases/${c.id}`, {
    method: "PATCH",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-octonote-agent": "codex" },
    body: JSON.stringify({ document: docOf([rect("a", 0, 0, { text: "Mine" }), rect("b", 200, 0, { text: "From Codex" })]) }),
  });
  expect(res.status).toBe(200);
  await expect(ui.item("b")).toHaveCount(1, { timeout: 15_000 });
  await expect(page.getByText(/Updated by .* via Codex/)).toBeVisible();
  if (SHOTS) {
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOTS}/3-canvas-live.png` });
  }
  // Undo takes the agent's box away again, and that is saved.
  await page.getByRole("button", { name: "Undo" }).last().click();
  await expect(ui.item("b")).toHaveCount(0);
  await expect.poll(async () => (await api.getCanvas(c.id)).document.items.length, { timeout: 10_000 }).toBe(1);
});
