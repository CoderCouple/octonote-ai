/**
 * Where the current request came from (web, mobile, the CLI, an assistant
 * app over MCP), which agent said it was behind a CLI call, and which open
 * tab sent it. ChangeEventsService reads it so live events can say "Sunil via
 * Claude Code" and a tab can skip its own saves, without every service
 * passing it along.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { Observable } from "rxjs";
import { AGENT_HEADER, SESSION_HEADER } from "@octonote/shared";
import { activitySource } from "./activity.service";

export interface RequestOrigin {
  via: "web" | "mobile" | "cli" | "mcp";
  /** e.g. "claude-code"; only from CLI requests. */
  agent: string | null;
  /** The editor tab's id (SESSION_HEADER). */
  session: string | null;
}

const storage = new AsyncLocalStorage<RequestOrigin>();

/** The origin of the request being handled; a server-side default outside one. */
export function requestOrigin(): RequestOrigin {
  return storage.getStore() ?? { via: "web", agent: null, session: null };
}

/** Runs `fn` as if it were a request with this origin (tests, jobs). */
export function withRequestOrigin<T>(origin: RequestOrigin, fn: () => T): T {
  return storage.run(origin, fn);
}

const clean = (v: string | string[] | undefined, max: number): string | null => {
  const s = Array.isArray(v) ? v[0] : v;
  if (!s) return null;
  const t = s.trim().slice(0, max);
  return /^[\w.:-]+$/.test(t) ? t : null;
};

export function originOf(req: {
  url?: string;
  user?: { cliTokenId?: string };
  headers?: Record<string, string | string[] | undefined>;
}): RequestOrigin {
  const headers = req.headers ?? {};
  const via = req.url?.startsWith("/mcp") ? "mcp" : activitySource(req.user ?? {}, headers);
  return {
    via,
    agent: via === "cli" ? clean(headers[AGENT_HEADER], 40) : null,
    session: clean(headers[SESSION_HEADER], 64),
  };
}

/** Runs each handler inside its request's origin. */
@Injectable()
export class RequestOriginInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle();
    const origin = originOf(context.switchToHttp().getRequest());
    // Subscribing inside run() starts the handler there, so its awaits keep the store.
    return new Observable((subscriber) => storage.run(origin, () => next.handle().subscribe(subscriber)));
  }
}
