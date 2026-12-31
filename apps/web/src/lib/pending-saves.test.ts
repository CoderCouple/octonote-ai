import { describe, expect, it } from "vitest";
import { savesSettled, trackSave } from "./pending-saves";

/** A promise resolved (or rejected) by hand. */
function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("pending saves", () => {
  it("resolves at once with nothing in flight", async () => {
    await expect(savesSettled("pag_none")).resolves.toBeUndefined();
  });

  it("waits for the item's save, not other items'", async () => {
    const mine = deferred();
    const other = deferred();
    void trackSave("pag_a", mine.promise);
    void trackSave("pag_b", other.promise);
    let done = false;
    const waiting = savesSettled("pag_a").then(() => (done = true));
    await new Promise((r) => setTimeout(r, 5));
    expect(done).toBe(false);
    mine.resolve();
    await waiting;
    expect(done).toBe(true);
    other.resolve();
  });

  it("a failed save settles too", async () => {
    const save = deferred();
    const tracked = trackSave("pag_c", save.promise).catch(() => undefined);
    const waiting = savesSettled("pag_c");
    save.reject(new Error("offline"));
    await tracked;
    await expect(waiting).resolves.toBeUndefined();
  });

  it("waits for a save started as the previous one finished", async () => {
    const first = deferred();
    const second = deferred();
    let secondDone = false;
    // Like an editor sending its next pending change once the last save is back.
    void trackSave("dck_a", first.promise).then(() => {
      void trackSave("dck_a", second.promise.then(() => void (secondDone = true)));
    });
    const waiting = savesSettled("dck_a");
    first.resolve();
    await new Promise((r) => setTimeout(r, 5));
    second.resolve();
    await waiting;
    expect(secondDone).toBe(true);
  });

  it("without an id, waits for every item", async () => {
    const a = deferred();
    void trackSave("cnv_a", a.promise);
    let done = false;
    const waiting = savesSettled().then(() => (done = true));
    await new Promise((r) => setTimeout(r, 5));
    expect(done).toBe(false);
    a.resolve();
    await waiting;
    expect(done).toBe(true);
  });
});
