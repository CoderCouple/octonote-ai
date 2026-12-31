/**
 * In-process fan-out of item changes to open live streams (GET /live).
 * ChangeEventsService publishes every note, canvas and deck change here.
 *
 * One API instance today, so an EventEmitter is enough. With several
 * instances this becomes Postgres LISTEN/NOTIFY (or Redis) behind the same
 * publish/subscribe methods.
 */
import { EventEmitter } from "node:events";
import { Injectable } from "@nestjs/common";
import type { LiveKind } from "@octonote/shared";
import type { RequestOrigin } from "./request-origin";

export interface LiveChange {
  workspaceId: string;
  kind: LiveKind;
  id: string;
  action: string;
  revision: number | null;
  fields: string[];
  userId: string | null;
  origin: RequestOrigin;
  at: string;
}

@Injectable()
export class LiveEventsService {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  publish(change: LiveChange): void {
    this.emitter.emit("change", change);
  }

  /** Returns the unsubscribe function. */
  subscribe(listener: (change: LiveChange) => void): () => void {
    this.emitter.on("change", listener);
    return () => this.emitter.off("change", listener);
  }

  /** Open streams, for tests and health. */
  listenerCount(): number {
    return this.emitter.listenerCount("change");
  }
}
