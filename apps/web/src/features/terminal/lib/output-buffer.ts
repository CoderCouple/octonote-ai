/**
 * Holds a session's output until its xterm has loaded (the shell's first
 * prompt usually arrives before it), then passes output straight through.
 * Capped, so a chatty process can't grow the tab's memory while it waits.
 */
const MAX_BUFFERED_CHARS = 256 * 1024;

export class OutputBuffer {
  private readonly pending = new Map<string, string[]>();
  private readonly sizes = new Map<string, number>();
  private readonly writers = new Map<string, (data: string) => void>();

  push(sessionId: string, data: string) {
    const writer = this.writers.get(sessionId);
    if (writer) return writer(data);
    const chunks = this.pending.get(sessionId) ?? [];
    chunks.push(data);
    let size = (this.sizes.get(sessionId) ?? 0) + data.length;
    // Keep the newest output: drop whole chunks from the front.
    while (size > MAX_BUFFERED_CHARS && chunks.length > 1) size -= chunks.shift()!.length;
    this.pending.set(sessionId, chunks);
    this.sizes.set(sessionId, size);
  }

  /** Writes what was held, then everything new. Returns the detach function. */
  attach(sessionId: string, writer: (data: string) => void): () => void {
    const held = this.pending.get(sessionId);
    this.pending.delete(sessionId);
    this.sizes.delete(sessionId);
    if (held?.length) writer(held.join(""));
    this.writers.set(sessionId, writer);
    return () => {
      if (this.writers.get(sessionId) === writer) this.writers.delete(sessionId);
    };
  }

  drop(sessionId: string) {
    this.pending.delete(sessionId);
    this.sizes.delete(sessionId);
    this.writers.delete(sessionId);
  }
}
