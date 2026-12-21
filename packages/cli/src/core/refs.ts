/**
 * Octonote ids carry their kind (pag_ note, cnv_ canvas, stk_ or prj_
 * stack, ntb_ project, dck_ deck), so most commands accept any id and know
 * what it is. Stacks made before 2026-12-20 keep their prj_ ids; folders
 * keep ntb_ (prj_ already means a stack). KIND_NAME is what people and
 * agents see; the internal kinds match the API's.
 */
import { usage } from "./errors.js";

export type Kind = "page" | "canvas" | "stack" | "project" | "deck";

export const KIND_BY_PREFIX: Record<string, Kind> = {
  pag: "page",
  cnv: "canvas",
  stk: "stack",
  prj: "stack",
  ntb: "project",
  dck: "deck",
};

/** What people call each kind. */
export const KIND_NAME: Record<Kind, string> = {
  page: "note",
  canvas: "canvas",
  stack: "stack",
  project: "project",
  deck: "deck",
};

const APP_PATH: Record<Kind, string> = {
  page: "n",
  canvas: "c",
  stack: "stack",
  project: "project",
  deck: "d",
};

const ID_PATTERN = "(pag|cnv|stk|prj|ntb|dck)_[0-9a-f-]{36}";

const ID_RE =
  /^(pag|cnv|stk|prj|ntb|dck)_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A stack id, old (prj_) or new (stk_). */
export const STACK_ID = /(stk|prj)_[0-9a-f-]{36}/;

/** Accepts a bare id or an app / share URL that contains one. */
export function parseRef(
  input: string,
  expect?: Kind,
): { kind: Kind; id: string } {
  const match = input.match(new RegExp(ID_PATTERN));
  const id = match?.[0];
  if (!id || !ID_RE.test(id)) {
    throw usage(
      `"${input}" isn't an Octonote id.`,
      "Ids look like pag_… (note), cnv_… (canvas), stk_… or prj_… (stack), ntb_… (project) or dck_… (deck). `octonote list` shows them.",
    );
  }
  const kind = KIND_BY_PREFIX[id.slice(0, 3)]!;
  if (expect && kind !== expect) {
    throw usage(`${id} is a ${KIND_NAME[kind]}, not a ${KIND_NAME[expect]}.`);
  }
  return { kind, id };
}

export function appUrl(webUrl: string, kind: Kind, id: string) {
  return `${webUrl}/${APP_PATH[kind]}/${id}`;
}
