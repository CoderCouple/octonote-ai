import { describe, expect, it } from "vitest";
import { ASK_AGAIN_AFTER, counted, FIRST_ASK, later, reviewed, reviewState, shouldAsk } from "../src/review";

const clip = (s = reviewState(undefined), n = 1) => {
  for (let i = 0; i < n; i++) s = counted(s);
  return s;
};

describe("asking for a review", () => {
  it("waits for a few clips before asking", () => {
    expect(shouldAsk(clip(undefined, FIRST_ASK - 1))).toBe(false);
    expect(shouldAsk(clip(undefined, FIRST_ASK))).toBe(true);
  });

  it("stops asking once they've gone to review", () => {
    expect(shouldAsk(clip(reviewed(clip(undefined, FIRST_ASK)), 100))).toBe(false);
  });

  it("asks once more after Not now, then never again", () => {
    const first = later(clip(undefined, FIRST_ASK));
    expect(shouldAsk(first)).toBe(false);
    expect(shouldAsk(clip(first, ASK_AGAIN_AFTER - 1))).toBe(false);
    const again = clip(first, ASK_AGAIN_AFTER);
    expect(shouldAsk(again)).toBe(true);
    expect(shouldAsk(clip(later(again), 1000))).toBe(false);
  });

  it("treats junk in storage as a fresh start", () => {
    expect(reviewState({ clips: "9", askAt: -1, done: "yes" })).toEqual({ clips: 0, askAt: FIRST_ASK, asked: 0, done: false });
    expect(reviewState(null)).toEqual(reviewState(undefined));
  });
});
