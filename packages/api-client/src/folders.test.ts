import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "./client";
import { createFolder, deleteFolder, moveItem, reorderFolders } from "./folders";

function client() {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    return new Response(JSON.stringify({ result: { ok: true }, statusCode: 200, message: "ok", success: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  return { api: createApiClient({ baseUrl: "https://api.test", fetchImpl: fetchImpl as unknown as typeof fetch }), calls };
}

describe("folder calls", () => {
  it("hit the folder routes with the right bodies", async () => {
    const { api, calls } = client();
    await createFolder(api, "ntb_1", { name: "Week 1", parentId: null });
    await reorderFolders(api, "ntb_1", ["fld_2", "fld_1"]);
    await moveItem(api, "pages", "pag_1", { projectId: "ntb_1", folderId: "fld_1" });
    await deleteFolder(api, "fld_1");
    expect(calls).toEqual([
      { url: "https://api.test/projects/ntb_1/folders", method: "POST", body: { name: "Week 1", parentId: null } },
      { url: "https://api.test/projects/ntb_1/folders/reorder", method: "POST", body: { ids: ["fld_2", "fld_1"] } },
      { url: "https://api.test/pages/pag_1/move", method: "POST", body: { projectId: "ntb_1", folderId: "fld_1" } },
      { url: "https://api.test/folders/fld_1", method: "DELETE", body: undefined },
    ]);
  });
});
