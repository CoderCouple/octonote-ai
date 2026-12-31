"use client";

/**
 * The terminal: a quiet rounded panel that slides up under the editor, with
 * session pills, "+ Claude / + Codex / + Gemini / + Shell" chips and a
 * "Runs on" select. Mount it once per page (it listens for Ctrl+`); it stays
 * mounted while hidden so sessions keep running.
 *
 * Runs on: "This computer" inside the desktop app, else the person's own
 * computers running `octonote connect` (through the relay). Nothing is sent
 * anywhere until the person has picked a computer and started a session.
 */
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Plus, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { getDesktopBridge, type AgentCommand, type OctonoteDesktopBridge, type TerminalProject } from "./desktop-bridge";
import type { TerminalBackend } from "./lib/backend";
import { createBackend, fetchTerminalHosts, isSupportSession, type TerminalTarget } from "./lib/backends";
import { OutputBuffer } from "./lib/output-buffer";
import { TERMINAL_MAX_SESSIONS_PER_HOST, type TerminalHost } from "./lib/protocol";
import { useTerminalHotkey, useTerminalPanel } from "./use-terminal-panel";

const TerminalView = dynamic(() => import("./terminal-view"), { ssr: false });

const HEIGHT_KEY = "octonote.terminal.height";
const DEFAULT_HEIGHT = 320;
const MIN_HEIGHT = 180;
/** The panel's outer margin (12px) on every side but the top. */
const MARGIN = 12;

const STARTERS: Array<{ command: AgentCommand | null; label: string }> = [
  { command: "claude", label: "Claude" },
  { command: "codex", label: "Codex" },
  { command: "gemini", label: "Gemini" },
  { command: null, label: "Shell" },
];

interface Session {
  id: string;
  label: string;
  command: AgentCommand | null;
  targetKey: string;
  targetLabel: string;
  /** Exit code once it has ended; the pill stays until closed. */
  exitCode: number | null;
}

export function TerminalPanel({
  workspaceId,
  project = null,
  onClose,
}: {
  workspaceId: string;
  project?: TerminalProject | null;
  onClose: () => void;
}) {
  useTerminalHotkey();
  const open = useTerminalPanel((s) => s.open);
  // Only known after mount: the server never sees the desktop bridge.
  const [bridge, setBridge] = useState<OctonoteDesktopBridge | null>(null);
  const [support, setSupport] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setBridge(getDesktopBridge());
    setSupport(isSupportSession());
    setMounted(true);
  }, []);

  // xterm and the hosts list load the first time the panel opens, not before.
  const [everOpened, setEverOpened] = useState(false);
  useEffect(() => {
    if (open) setEverOpened(true);
  }, [open]);

  const hosts = useQuery({
    queryKey: ["terminal", "hosts", workspaceId],
    queryFn: ({ signal }) => fetchTerminalHosts(signal),
    enabled: mounted && open && !bridge && !support,
    refetchInterval: open ? 10_000 : false,
  });

  const agents = useQuery({
    queryKey: ["terminal", "desktop-agents"],
    queryFn: () => bridge!.agents.detect(),
    enabled: !!bridge && open,
    staleTime: 60_000,
  });

  const targets = useMemo<TerminalTarget[]>(() => {
    if (bridge) return [{ kind: "desktop", key: "desktop", label: "This computer" }];
    return (hosts.data ?? []).map((h: TerminalHost) => ({
      kind: "relay",
      key: `relay:${h.hostId}`,
      hostId: h.hostId,
      label: h.name || "Unnamed computer",
    }));
  }, [bridge, hosts.data]);

  // Inside the desktop app the computer is this one; a relay host is always picked by hand.
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const targetKey = bridge ? "desktop" : pickedKey;
  const target = targets.find((t) => t.key === targetKey) ?? null;
  useEffect(() => {
    // The picked computer stopped `octonote connect`: make the person pick again.
    if (!bridge && pickedKey && hosts.data && !targets.some((t) => t.key === pickedKey)) setPickedKey(null);
  }, [bridge, pickedKey, hosts.data, targets]);

  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [starting, setStarting] = useState<AgentCommand | "shell" | null>(null);
  const buffer = useRef(new OutputBuffer()).current;
  const backends = useRef(new Map<string, { backend: TerminalBackend; off: Array<() => void> }>());

  const attach = useCallback((id: string, write: (data: string) => void) => buffer.attach(id, write), [buffer]);

  const backendFor = useCallback(
    (t: TerminalTarget): TerminalBackend => {
      const existing = backends.current.get(t.key);
      if (existing) return existing.backend;
      const backend = createBackend(t, bridge);
      const off = [
        backend.onData((id, data) => buffer.push(id, data)),
        backend.onExit((id, code) => {
          const lost = code === -1;
          buffer.push(id, `\r\n\x1b[2m[${lost ? "Connection lost" : `Exited with code ${code}`}]\x1b[0m\r\n`);
          setSessions((list) => list.map((s) => (s.id === id ? { ...s, exitCode: code } : s)));
        }),
        // One session's trouble goes in its own terminal (its exit follows); the rest is a toast.
        backend.onError((message, id) =>
          id ? buffer.push(id, `\r\n\x1b[2m${message}\x1b[0m`) : toast.error(message),
        ),
      ];
      backends.current.set(t.key, { backend, off });
      return backend;
    },
    [bridge, buffer],
  );

  const releaseBackend = useCallback((key: string) => {
    const entry = backends.current.get(key);
    if (!entry) return;
    backends.current.delete(key);
    for (const off of entry.off) off();
    entry.backend.dispose();
  }, []);

  // Leaving the page ends every session.
  useEffect(() => {
    const map = backends.current;
    return () => {
      for (const key of [...map.keys()]) {
        const entry = map.get(key)!;
        for (const off of entry.off) off();
        entry.backend.dispose();
      }
      map.clear();
    };
  }, []);

  const bodyRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);

  // Hiding makes the panel inert; focus inside would drop to <body>. Remember
  // where the person came from and go back there (else the Terminal button).
  // Layout effects run before the browser moves focus out of the inert panel.
  const returnFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const section = sectionRef.current;
    const active = document.activeElement;
    if (open) {
      if (active instanceof HTMLElement && active !== document.body && !section?.contains(active)) {
        returnFocus.current = active;
      }
      return;
    }
    if (!section || !active || !section.contains(active)) return;
    const back = returnFocus.current;
    returnFocus.current = null;
    const target =
      back && back.isConnected ? back : document.querySelector<HTMLElement>("[data-terminal-toggle]");
    if (target) target.focus();
    else (active as HTMLElement).blur?.();
  }, [open]);

  const start = async (command: AgentCommand | null) => {
    if (!target || starting) return;
    const backend = backendFor(target);
    const el = bodyRef.current;
    // A first guess at the size; the view fits itself and sends the real one.
    const cols = Math.max(20, Math.floor(((el?.clientWidth ?? 800) - 24) / 7.8));
    const rows = Math.max(5, Math.floor(((el?.clientHeight ?? 260) - 16) / 16.25));
    setStarting(command ?? "shell");
    try {
      const id = await backend.open({ cols, rows, cwd: null, command, project });
      const base = command ?? "shell";
      setSessions((list) => {
        const same = list.filter((s) => s.command === command).length;
        return [
          ...list,
          {
            id,
            label: same > 0 ? `${base} ${same + 1}` : base,
            command,
            targetKey: target.key,
            targetLabel: target.label,
            exitCode: null,
          },
        ];
      });
      setActiveId(id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't start the terminal.");
      if (target.kind === "relay" && !sessions.some((s) => s.targetKey === target.key)) releaseBackend(target.key);
    } finally {
      setStarting(null);
    }
  };

  const closeSession = (id: string) => {
    const session = sessions.find((s) => s.id === id);
    if (!session) return;
    backends.current.get(session.targetKey)?.backend.close(id);
    buffer.drop(id);
    const rest = sessions.filter((s) => s.id !== id);
    setSessions(rest);
    if (activeId === id) setActiveId(rest.at(-1)?.id ?? null);
    // A relay host with nothing left open: hang up instead of idling.
    if (session.targetKey !== "desktop" && !rest.some((s) => s.targetKey === session.targetKey)) {
      releaseBackend(session.targetKey);
    }
  };

  // Height: dragged from the top edge, remembered per device.
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(HEIGHT_KEY));
      if (saved >= MIN_HEIGHT) setHeight(saved);
    } catch {
      // Storage blocked: the default height is fine.
    }
  }, []);
  const maxHeight = () => Math.max(MIN_HEIGHT, Math.round(window.innerHeight * 0.8));
  const onDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = height;
    let next = startHeight;
    setDragging(true);
    const move = (ev: PointerEvent) => {
      next = Math.min(maxHeight(), Math.max(MIN_HEIGHT, startHeight + (startY - ev.clientY)));
      setHeight(next);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDragging(false);
      try {
        localStorage.setItem(HEIGHT_KEY, String(Math.round(next)));
      } catch {
        // Not remembered; it still works.
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const onDragKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const next = Math.min(maxHeight(), Math.max(MIN_HEIGHT, height + (e.key === "ArrowUp" ? 24 : -24)));
    setHeight(next);
    try {
      localStorage.setItem(HEIGHT_KEY, String(next));
    } catch {
      // Not remembered.
    }
  };

  const countOnTarget = target ? sessions.filter((s) => s.targetKey === target.key && s.exitCode === null).length : 0;
  const full = countOnTarget >= TERMINAL_MAX_SESSIONS_PER_HOST;
  const installed = agents.data;

  return (
    <div
      className={cn(
        "shrink-0 overflow-hidden",
        !dragging && "transition-[height] duration-200 ease-out motion-reduce:transition-none",
      )}
      // Clamped to the window on narrow screens.
      style={{ height: open ? `min(${height + MARGIN}px, 85svh)` : 0 }}
      aria-hidden={!open}
      inert={!open}
    >
      <section
        ref={sectionRef}
        aria-label="Terminal"
        className="bg-background border-border mx-2 flex h-[calc(100%-8px)] flex-col overflow-hidden rounded-xl border shadow-sm sm:mx-3 sm:h-[calc(100%-12px)]"
      >
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize terminal"
          aria-valuenow={height}
          aria-valuemin={MIN_HEIGHT}
          tabIndex={0}
          onPointerDown={onDragStart}
          onKeyDown={onDragKey}
          className="group flex h-2 shrink-0 cursor-row-resize items-center justify-center focus-visible:outline-none"
        >
          <span className="bg-border group-hover:bg-input group-focus-visible:bg-ring h-1 w-10 rounded-full transition-colors" />
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-3 pb-2">
          <div className="-mx-1 flex min-w-0 flex-1 items-center gap-1 overflow-x-auto px-1">
            {sessions.map((s) => (
              <SessionPill
                key={s.id}
                session={s}
                active={s.id === activeId}
                onSelect={() => setActiveId(s.id)}
                onClose={() => closeSession(s.id)}
              />
            ))}
            {target && !support ? (
              <div className={cn("flex items-center gap-1", sessions.length > 0 && "ml-1")}>
                {STARTERS.map(({ command, label }) => {
                  const missing = !!command && !!installed && !installed[command];
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => void start(command)}
                      disabled={!!starting || full || missing}
                      title={
                        missing
                          ? `${label} isn't installed on this computer`
                          : full
                            ? `${TERMINAL_MAX_SESSIONS_PER_HOST} terminals are open on ${target.label}`
                            : `Open ${command ? label : "a shell"} on ${target.label}`
                      }
                      className={cn(
                        "border-border text-muted-foreground hover:text-foreground hover:bg-muted inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs transition-colors disabled:pointer-events-none disabled:opacity-50",
                        starting === (command ?? "shell") && "animate-pulse",
                      )}
                    >
                      <Plus className="size-3" aria-hidden />
                      {label}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {!support ? (
              <label className="text-muted-foreground flex items-center gap-2 text-xs">
                <span className="hidden sm:inline">Runs on</span>
                <Select
                  value={targetKey ?? undefined}
                  onValueChange={setPickedKey}
                  disabled={!!bridge || targets.length === 0}
                >
                  <SelectTrigger size="sm" className="h-7 max-w-48 rounded-lg px-2.5 text-xs shadow-none">
                    <SelectValue placeholder={targets.length === 0 ? "No computers" : "Pick a computer"} />
                  </SelectTrigger>
                  <SelectContent position="popper" align="end">
                    {targets.map((t) => (
                      <SelectItem key={t.key} value={t.key} className="text-xs">
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              title="Hide terminal (Ctrl+`)"
              aria-label="Hide terminal"
              className="text-muted-foreground hover:text-foreground hover:bg-muted grid size-7 place-items-center rounded-lg transition-colors"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div ref={bodyRef} className="border-border relative min-h-0 flex-1 border-t">
          {sessions.length === 0 ? (
            <EmptyState
              support={support}
              loading={!bridge && hosts.isPending && open}
              error={!bridge && hosts.isError && !hosts.data}
              retrying={hosts.isFetching}
              onRetry={() => void hosts.refetch()}
              hasTargets={targets.length > 0}
              picked={!!target}
            />
          ) : null}
          {everOpened
            ? sessions.map((s) => {
                const entry = backends.current.get(s.targetKey);
                if (!entry) return null;
                return (
                  <div key={s.id} hidden={s.id !== activeId} className="absolute inset-0 py-2 pl-3 pr-1">
                    <TerminalView
                      backend={entry.backend}
                      sessionId={s.id}
                      active={open && s.id === activeId}
                      attach={attach}
                    />
                  </div>
                );
              })
            : null}
        </div>
      </section>
    </div>
  );
}

function SessionPill({
  session,
  active,
  onSelect,
  onClose,
}: {
  session: Session;
  active: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const ended = session.exitCode !== null;
  return (
    <div
      className={cn(
        "group/pill inline-flex h-7 shrink-0 items-center rounded-full pl-2.5 pr-1 text-xs transition-colors",
        active ? "bg-muted text-foreground-strong font-medium" : "text-muted-foreground hover:bg-muted/60",
      )}
      title={`${session.label} on ${session.targetLabel}${ended ? " (ended)" : ""}`}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={active}
        className="focus-visible:ring-ring inline-flex items-center gap-1.5 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-offset-background"
      >
        <span
          aria-hidden
          className={cn("size-1.5 rounded-full", ended ? "bg-foreground-subtle" : "bg-foreground")}
        />
        <span className={cn(ended && "line-through decoration-1")}>{session.label}</span>
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label={`Close ${session.label}`}
        className={cn(
          // Faint rather than invisible, so it never reads as a hidden control.
          "hover:bg-accent focus-visible:ring-ring ml-0.5 grid size-5 place-items-center rounded-full opacity-40 outline-none transition-opacity group-hover/pill:opacity-100 focus-visible:opacity-100 focus-visible:ring-2",
          active && "opacity-70",
        )}
      >
        <X className="size-3" />
      </button>
    </div>
  );
}

function EmptyState({
  support,
  loading,
  error,
  retrying,
  onRetry,
  hasTargets,
  picked,
}: {
  support: boolean;
  loading: boolean;
  /** Listing the computers failed (not "there are none"). */
  error: boolean;
  retrying: boolean;
  onRetry: () => void;
  hasTargets: boolean;
  picked: boolean;
}) {
  let body: React.ReactNode;
  if (support) {
    body = <p>Terminals are off while you view someone else&apos;s account.</p>;
  } else if (error) {
    body = (
      <>
        <p className="text-foreground-strong font-medium">Couldn&apos;t reach your computers.</p>
        <p>
          If <code className="font-mono">octonote connect</code> is running, the problem is on our side. Try again in a
          moment.
        </p>
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="border-border text-foreground hover:bg-muted focus-visible:ring-ring inline-flex h-7 items-center rounded-full border px-3 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 disabled:opacity-50"
        >
          {retrying ? "Retrying…" : "Retry"}
        </button>
      </>
    );
  } else if (picked) {
    body = <p>Start Claude Code, Codex, Gemini or a shell with the buttons above.</p>;
  } else if (loading) {
    body = <p>Looking for your computers…</p>;
  } else if (hasTargets) {
    body = <p>Pick a computer under &ldquo;Runs on&rdquo; to open a terminal on it.</p>;
  } else {
    body = (
      <>
        <p className="text-foreground-strong font-medium">Open terminals on your own computer</p>
        <p>Run this in a terminal there, then pick it under &ldquo;Runs on&rdquo;:</p>
        <CopyCommand command="octonote connect" />
        <p className="text-foreground-subtle text-xs">
          No CLI yet? <code className="font-mono">npm i -g @octonote/cli</code>. Or use the Octonote desktop app, which
          runs terminals on the computer it&apos;s open on.
        </p>
      </>
    );
  }
  return (
    <div className="text-muted-foreground absolute inset-0 flex flex-col items-center justify-center gap-2 overflow-y-auto p-6 text-center text-sm">
      {body}
    </div>
  );
}

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(command).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          },
          () => toast.error("Couldn't copy. Select the text instead."),
        );
      }}
      className="border-border bg-muted text-foreground hover:bg-accent inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-xs transition-colors"
      aria-label={`Copy ${command}`}
    >
      <span className="select-all">{command}</span>
      {copied ? <Check className="size-3.5" /> : <Copy className="text-muted-foreground size-3.5" />}
    </button>
  );
}
