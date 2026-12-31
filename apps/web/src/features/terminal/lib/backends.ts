"use client";

/**
 * Wires the backends to this app: the API address and the signed-in person's
 * token. Kept apart from the backends so their tests need no env or session.
 */
import { env } from "@/env/client";
import { bearerToken } from "@/lib/api/client-fetch";
import { readSupportToken } from "@/lib/support-session";
import type { OctonoteDesktopBridge } from "../desktop-bridge";
import { DesktopBackend } from "./desktop-backend";
import { relaySocketUrl } from "./protocol";
import { RelayBackend, listRelayHosts } from "./relay-backend";

/** "Runs on": this computer through the desktop app, or a connected host. */
export type TerminalTarget =
  | { kind: "desktop"; key: "desktop"; label: string }
  | { kind: "relay"; key: string; hostId: string; label: string };

export function createBackend(target: TerminalTarget, bridge: OctonoteDesktopBridge | null) {
  if (target.kind === "desktop") {
    if (!bridge) throw new Error("The desktop app isn't available.");
    return new DesktopBackend(bridge);
  }
  return new RelayBackend({
    url: relaySocketUrl(env.NEXT_PUBLIC_API_URL),
    hostId: target.hostId,
    hostName: target.label,
    getToken: bearerToken,
  });
}

export function fetchTerminalHosts(signal?: AbortSignal) {
  return listRelayHosts({ apiUrl: env.NEXT_PUBLIC_API_URL, getToken: bearerToken, signal });
}

/** Staff viewing an account read-only: the relay refuses support tokens, so terminals are off. */
export function isSupportSession(): boolean {
  return readSupportToken() !== null;
}
