/**
 * Admin → Engagement: stickiness, return frequency, weekly new / retained /
 * resurrected / churned, sign-up cohorts and first-day activation, from
 * people's active days.
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { users } from "../../src/db/schemas/users";
import { engagementFrom, type EngagementPerson } from "../../src/service/admin-engagement.service";
import { createHarness, type Harness } from "./harness";

const person = (id: string, signupDay: string): EngagementPerson => ({
  id,
  name: id,
  email: `${id}@example.com`,
  createdAt: `${signupDay}T09:00:00.000Z`,
  signupDay,
});

describe("the numbers", () => {
  // Friday 4 Dec 2026; tracking began 14 Oct.
  const e = engagementFrom({
    today: "2026-12-04",
    trackingSince: "2026-10-14",
    people: [person("a", "2026-11-02"), person("b", "2026-11-02"), person("c", "2026-12-04"), person("old", "2026-09-01")],
    days: new Map([
      ["a", ["2026-11-02", "2026-11-03", "2026-11-10", "2026-12-01", "2026-12-03"]],
      ["b", ["2026-11-02"]],
      ["c", ["2026-12-04"]],
      ["old", ["2026-12-02"]],
    ]),
    sources30: new Map([
      ["a", new Set(["web", "cli"])],
      ["c", new Set(["web"])],
      ["old", new Set(["mobile"])],
    ]),
    createdFirstDay: new Set(["a"]),
  });

  it("measures stickiness and how often people come back", () => {
    expect(e.summary).toMatchObject({
      activeMonth: 3,
      activeWeek: 3,
      returningMonth: 1,
      avgActiveDays: 1.7,
      medianActiveDays: 1,
      medianGapDays: 4.5,
      neverReturned: { cohort: 2, n: 1 },
    });
    expect(e.summary.stickiness).toBeCloseTo(5 / 30 / 3);
    expect(e.frequency.find((f) => f.label === "1 day")).toMatchObject({ month: 2, allTime: 3 });
    expect(e.frequency.find((f) => f.label === "5–9 days")).toMatchObject({ month: 0, allTime: 1 });
  });

  it("counts returns only for sign-ups old enough and since tracking began", () => {
    expect(e.returnCurve.find((r) => r.afterDays === 7)).toMatchObject({ eligible: 2, returned: 1 });
    expect(e.returnCurve.find((r) => r.afterDays === 30)).toMatchObject({ eligible: 2, returned: 1 });
    expect(e.activation).toEqual({ created: { cohort: 1, returned: 1 }, didNot: { cohort: 1, returned: 0 } });
  });

  it("splits each week into new, retained, resurrected and churned", () => {
    expect(e.weeks.at(-1)).toEqual({ week: "2026-11-30", active: 3, new: 1, retained: 0, resurrected: 2, churned: 0 });
    expect(e.weeks.find((w) => w.week === "2026-11-09")).toMatchObject({ active: 1, retained: 1 });
    expect(e.weeks.find((w) => w.week === "2026-11-16")).toMatchObject({ active: 0, churned: 1 });
    expect(e.weeks[0]!.week).toBe("2026-10-12"); // tracking's first week, not before
  });

  it("follows each sign-up week as a cohort", () => {
    const nov2 = e.cohorts.find((c) => c.week === "2026-11-02")!;
    expect(nov2.size).toBe(2);
    expect(nov2.active.slice(0, 6)).toEqual([2, 1, 0, 0, 1, null]);
    expect(e.cohorts.map((c) => c.week)).toEqual(["2026-11-02", "2026-11-30"]); // "old" signed up before tracking
  });

  it("ranks the most engaged people", () => {
    expect(e.top[0]).toMatchObject({ id: "a", activeDays30: 3, activeDaysAll: 5, lastActive: "2026-12-03", sources: ["cli", "web"] });
    expect(e.bySource.find((s) => s.source === "web")).toEqual({ source: "web", users: 2, returning: 1 });
  });
});

describe("from the database", () => {
  let h: Harness;
  beforeEach(async () => {
    h = await createHarness();
  });

  it("reads activity and items, and can leave staff out", async () => {
    const admin = await h.signIn("staff@octonote.ai");
    const alice = await h.signIn("alice@example.com");
    await h.db.update(users).set({ isAdmin: true }).where(eq(users.id, admin.id));
    await h.pages.create(alice.workspaceId, { title: "Hi" }, alice.id);
    const day = 86_400_000;
    for (const ago of [0, 2, 5]) await h.activity.record(alice.id, "web", new Date(Date.now() - ago * day));
    await h.activity.record(admin.id, "web");

    const all = await h.adminEngagement.engagement(false);
    expect(all.summary.activeMonth).toBe(2);
    const e = await h.adminEngagement.engagement(true);
    expect(e.summary).toMatchObject({ activeMonth: 1, returningMonth: 1 });
    expect(e.top).toEqual([expect.objectContaining({ email: "alice@example.com", activeDays30: 3, items: 1, sources: ["web"] })]);
    expect(e.trackingSince).toBe(new Date(Date.now() - 5 * day).toISOString().slice(0, 10));
  });
});
