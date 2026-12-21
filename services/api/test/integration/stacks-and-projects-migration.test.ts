/**
 * Migration 0043: projects → stacks and notebooks → projects are renames, so
 * rows made before it (old prj_ / ntb_ ids, grants, audit kinds, deck
 * sources) all survive with the new names — and the hand-run rollback
 * puts them back.
 */
import { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveResourceKind } from "../../src/api/v1/request/kind-param";

const DIR = join(__dirname, "../../drizzle");
const U = "usr_00000000-0000-4000-8000-000000000001";
const W = "wsp_00000000-0000-4000-8000-000000000001";
const NB = "ntb_00000000-0000-4000-8000-000000000001";
const PRJ = "prj_00000000-0000-4000-8000-000000000001";
const PAGE = "pag_00000000-0000-4000-8000-000000000001";
const LOOSE = "pag_00000000-0000-4000-8000-000000000002";
const CNV = "cnv_00000000-0000-4000-8000-000000000001";
const DECK = "dck_00000000-0000-4000-8000-000000000001";

async function run(pg: PGlite, file: string) {
  for (const stmt of readFileSync(file, "utf8").split("--> statement-breakpoint")) {
    if (stmt.trim()) await pg.exec(stmt);
  }
}

async function before0043() {
  const pg = new PGlite();
  for (const f of readdirSync(DIR).filter((f) => f.endsWith(".sql") && f < "0043").sort()) await run(pg, join(DIR, f));
  await pg.exec(`
    insert into users (id, name, email) values ('${U}', 'Ann', 'ann@example.com');
    insert into workspaces (id, name, slug) values ('${W}', 'Ann', 'ann');
    insert into notebooks (id, workspace_id, created_by_user_id, name) values ('${NB}', '${W}', '${U}', 'Research');
    insert into projects (id, workspace_id, notebook_id, created_by_user_id, name) values ('${PRJ}', '${W}', '${NB}', '${U}', 'Auth');
    insert into pages (id, workspace_id, project_id, created_by_user_id, title, document) values ('${PAGE}', '${W}', '${PRJ}', '${U}', 'Auth · Note', '[]');
    insert into pages (id, workspace_id, notebook_id, created_by_user_id, title, document) values ('${LOOSE}', '${W}', '${NB}', '${U}', 'Loose', '[]');
    insert into canvases (id, workspace_id, project_id, created_by_user_id, title, document) values ('${CNV}', '${W}', '${PRJ}', '${U}', 'Auth · Canvas', '{}');
    insert into decks (id, workspace_id, notebook_id, created_by_user_id, title, document, source)
      values ('${DECK}', '${W}', '${NB}', '${U}', 'Talk', '{}', '{"kind":"project","id":"${PRJ}","split":"heading"}');
    insert into resource_shares (id, workspace_id, resource_kind, resource_id, granted_to_email, granted_by_user_id)
      values ('shr_1', '${W}', 'project', '${PRJ}', 'a@example.com', '${U}'), ('shr_2', '${W}', 'notebook', '${NB}', 'b@example.com', '${U}');
    insert into change_events (id, workspace_id, user_id, entity_type, entity_id, action, after) values
      ('evt_1', '${W}', '${U}', 'project', '${PRJ}', 'project.create', null),
      ('evt_2', '${W}', '${U}', 'notebook', '${NB}', 'notebook.create', null),
      ('evt_3', '${W}', '${U}', 'resource_share', 'shr_x', 'share.create', '{"kind":"notebook"}');
  `);
  return pg;
}

const rows = async (pg: PGlite, q: string) => (await pg.query<Record<string, unknown>>(q)).rows;

describe("migration 0043 (stacks and projects)", () => {
  it("keeps every row, id and link under the new names", async () => {
    const pg = await before0043();
    await run(pg, join(DIR, "0043_stacks_and_projects.sql"));

    expect(await rows(pg, "select id, project_id from stacks")).toEqual([{ id: PRJ, project_id: NB }]);
    expect(await rows(pg, "select id, name from projects")).toEqual([{ id: NB, name: "Research" }]);
    expect(await rows(pg, "select id, stack_id, project_id from pages order by id")).toEqual([
      { id: PAGE, stack_id: PRJ, project_id: null },
      { id: LOOSE, stack_id: null, project_id: NB },
    ]);
    expect(await rows(pg, "select stack_id from canvases")).toEqual([{ stack_id: PRJ }]);
    expect(await rows(pg, "select project_id, source->>'kind' as kind from decks")).toEqual([{ project_id: NB, kind: "stack" }]);
    expect(await rows(pg, "select resource_kind::text as k, resource_id from resource_shares order by k")).toEqual([
      { k: "project", resource_id: NB },
      { k: "stack", resource_id: PRJ },
    ]);
    expect(await rows(pg, "select entity_type, action, after->>'kind' as k from change_events order by action")).toEqual([
      { entity_type: "project", action: "project.create", k: null },
      { entity_type: "resource_share", action: "share.create", k: "project" },
      { entity_type: "stack", action: "stack.create", k: null },
    ]);
    // The constraints moved with the columns: one live note per stack, and never in a stack and a project at once.
    await expect(
      pg.exec(`insert into pages (id, workspace_id, stack_id, created_by_user_id, title, document) values ('pag_3', '${W}', '${PRJ}', '${U}', 'Two', '[]')`),
    ).rejects.toThrow(/pages_one_per_stack_idx/);
    await expect(
      pg.exec(`update pages set project_id = '${NB}' where id = '${PAGE}'`),
    ).rejects.toThrow(/pages_stack_xor_project/);
    // Deleting a project still moves its items out (ON DELETE SET NULL).
    await pg.exec(`delete from projects where id = '${NB}'`);
    expect(await rows(pg, `select project_id from pages where id = '${LOOSE}'`)).toEqual([{ project_id: null }]);
  });

  it("is undone by the hand-run rollback", async () => {
    const pg = await before0043();
    await run(pg, join(DIR, "0043_stacks_and_projects.sql"));
    await pg.exec(readFileSync(join(DIR, "rollback/0043_down.sql"), "utf8"));
    expect(await rows(pg, "select id, notebook_id from projects")).toEqual([{ id: PRJ, notebook_id: NB }]);
    expect(await rows(pg, "select id from notebooks")).toEqual([{ id: NB }]);
    expect(await rows(pg, "select resource_kind::text as k from resource_shares order by k")).toEqual([{ k: "notebook" }, { k: "project" }]);
    expect(await rows(pg, "select source->>'kind' as kind from decks")).toEqual([{ kind: "project" }]);
    expect(await rows(pg, "select action from change_events order by action")).toEqual([
      { action: "notebook.create" },
      { action: "project.create" },
      { action: "share.create" },
    ]);
  });
});

describe("kinds in URLs", () => {
  it("decides stack-or-project words by the id's prefix", () => {
    expect(resolveResourceKind("project", PRJ)).toBe("stack");
    expect(resolveResourceKind("project", "stk_x")).toBe("stack");
    expect(resolveResourceKind("project", NB)).toBe("project");
    expect(resolveResourceKind("notebook", NB)).toBe("project");
    expect(resolveResourceKind("stack", PRJ)).toBe("stack");
    expect(resolveResourceKind("split", PRJ)).toBe("stack");
    expect(resolveResourceKind("presentation", DECK)).toBe("deck");
    expect(resolveResourceKind("page", PAGE)).toBe("page");
    expect(() => resolveResourceKind("folder", NB)).toThrow();
  });
});
