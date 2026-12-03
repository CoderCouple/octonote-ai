/**
 * Asking for a Chrome Web Store review: once someone has made a few clips,
 * the side panel asks once, and once more later if they chose "Not now".
 * Counted and kept on this computer only (chrome.storage.local); nothing is
 * sent anywhere.
 */

export const REVIEW_URL =
  "https://chromewebstore.google.com/detail/octonote-clipper/nodgcdncnakmjegdjllaainjcgfkmapi/reviews";
export const REVIEW_KEY = "review";

/** Clips before the first ask, and more clips before asking again. */
export const FIRST_ASK = 5;
export const ASK_AGAIN_AFTER = 25;
/** "Not now" this many times and we stop asking. */
const MAX_ASKS = 2;

export interface ReviewState {
  clips: number;
  askAt: number;
  asked: number;
  done: boolean;
}

const INITIAL: ReviewState = { clips: 0, askAt: FIRST_ASK, asked: 0, done: false };

/** Whatever is stored, as a valid state. */
export function reviewState(stored: unknown): ReviewState {
  const s = (stored && typeof stored === "object" ? stored : {}) as Partial<ReviewState>;
  const n = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback);
  return {
    clips: n(s.clips, INITIAL.clips),
    askAt: n(s.askAt, INITIAL.askAt),
    asked: n(s.asked, INITIAL.asked),
    done: s.done === true,
  };
}

export const shouldAsk = (s: ReviewState) => !s.done && s.clips >= s.askAt;

export const counted = (s: ReviewState): ReviewState => ({ ...s, clips: s.clips + 1 });

export function later(s: ReviewState): ReviewState {
  const asked = s.asked + 1;
  return { ...s, asked, askAt: s.clips + ASK_AGAIN_AFTER, done: asked >= MAX_ASKS };
}

export const reviewed = (s: ReviewState): ReviewState => ({ ...s, done: true });

async function update(change: (s: ReviewState) => ReviewState) {
  const stored = await chrome.storage.local.get(REVIEW_KEY);
  await chrome.storage.local.set({ [REVIEW_KEY]: change(reviewState(stored[REVIEW_KEY])) });
}

/** Called after each clip the person makes (not restores). */
export const countClip = () => update(counted).catch(() => undefined);
export const askLater = () => update(later).catch(() => undefined);
export const markReviewed = () => update(reviewed).catch(() => undefined);

export async function readReview(): Promise<ReviewState> {
  return reviewState((await chrome.storage.local.get(REVIEW_KEY))[REVIEW_KEY]);
}
