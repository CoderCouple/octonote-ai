/**
 * GET /live?items=pag_…,cnv_… — a server-sent event stream of changes to the
 * notes, canvases and decks an editor has open, so it can reload them (or ask)
 * instead of saving over what the CLI, an agent or another tab just wrote.
 *
 * Optional auth, like GET /pages/:id: anyone who can view an item (link
 * viewers included) can follow it. Items the caller can't view are dropped
 * silently, and each event is checked again before it's sent, so losing
 * access stops the events. Events carry ids, revisions and the changer's name,
 * never content: the editor fetches the item itself.
 */
import { Controller, Get, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { LIVE_MAX_ITEMS, type LiveEvent, type LiveKind } from "@octonote/shared";
import type { OptionalAuthRequest } from "../../../auth/optional-supabase-auth.guard";
import { OptionalSupabaseAuthGuard } from "../../../auth/optional-supabase-auth.guard";
import { BadRequest } from "../../../common/error/error-factory";
import { SkipResponseInterceptor } from "../../../common/interceptor/skip-response-interceptor.decorator";
import { LiveEventsService, type LiveChange } from "../../../common/live-events.service";
import { PermissionsService } from "../../../common/permissions.service";
import { UsersRepository } from "../../../db/repository/users.repository";

const KIND_BY_PREFIX: Record<string, LiveKind> = { pag: "page", cnv: "canvas", dck: "deck" };
const ID_RE = /^(pag|cnv|dck)_[0-9a-f-]{36}$/;

/** Keeps proxies (Railway, Vercel) from closing an idle stream. */
const HEARTBEAT_MS = 25_000;

export function parseLiveItems(raw: string | undefined): { id: string; kind: LiveKind }[] {
  const ids = [...new Set((raw ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0) throw BadRequest("Pass the ids to follow as ?items=pag_…,cnv_…");
  if (ids.length > LIVE_MAX_ITEMS) throw BadRequest(`Follow at most ${LIVE_MAX_ITEMS} items per stream.`);
  return ids.map((id) => {
    if (!ID_RE.test(id)) throw BadRequest(`Not a note, canvas or deck id: ${id.slice(0, 60)}`);
    return { id, kind: KIND_BY_PREFIX[id.slice(0, 3)]! };
  });
}

@Controller("live")
export class LiveController {
  constructor(
    private readonly live: LiveEventsService,
    private readonly permissions: PermissionsService,
    private readonly users: UsersRepository,
  ) {}

  @Get()
  @UseGuards(OptionalSupabaseAuthGuard)
  @SkipResponseInterceptor()
  async follow(@Query("items") items: string | undefined, @Req() req: OptionalAuthRequest, @Res() reply: FastifyReply) {
    const wanted = parseLiveItems(items);
    const userId = req.user?.id ?? null;
    const canView = async (item: { id: string; kind: LiveKind }) =>
      this.permissions.require(userId, item, "view").then(
        () => true,
        () => false,
      );
    const allowed = new Map<string, LiveKind>();
    for (const item of wanted) if (await canView(item)) allowed.set(item.id, item.kind);

    reply.hijack();
    // Headers set on the reply (CORS) don't reach a raw response by themselves.
    const headers = Object.fromEntries(Object.entries(reply.getHeaders()).map(([k, v]) => [k, String(v)]));
    reply.raw.writeHead(200, {
      ...headers,
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    const send = (event: LiveEvent) => {
      if (!reply.raw.writableEnded) reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    send({ type: "ready", items: [...allowed.keys()] });

    const names = new Map<string, string | null>();
    const nameOf = async (id: string | null) => {
      if (!id) return null;
      if (!names.has(id)) names.set(id, (await this.users.findById(id))?.name?.trim() || null);
      return names.get(id) ?? null;
    };

    // In order, so a slow permission check can't swap two events of one item.
    let queue = Promise.resolve();
    const unsubscribe = this.live.subscribe((change: LiveChange) => {
      const kind = allowed.get(change.id);
      if (!kind) return;
      queue = queue.then(async () => {
        if (!(await canView({ id: change.id, kind }))) {
          allowed.delete(change.id);
          return;
        }
        send({
          type: "change",
          kind,
          id: change.id,
          action: change.action,
          revision: change.revision,
          fields: change.fields,
          origin: { userId: change.userId, name: await nameOf(change.userId), ...change.origin },
          at: change.at,
        });
      }).catch(() => undefined);
    });
    const heartbeat = setInterval(() => {
      if (!reply.raw.writableEnded) reply.raw.write(": ping\n\n");
    }, HEARTBEAT_MS);
    heartbeat.unref?.();
    reply.raw.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  }
}
