/**
 * Admin → Engagement: is Octonote sticky? Stickiness (DAU/MAU), how often
 * people come back, weekly new / retained / resurrected / churned, sign-up
 * week cohorts, return after N days, and whether making something on day
 * one predicts coming back.
 *
 * Everything comes from `activity_days` (one row per person, UTC day and
 * app), so a visit is a day. The queries read each person's distinct active
 * days over the last half year and `engagementFrom` does the counting, which
 * stays cheap at our size (people × active days); move it into SQL if that
 * ever gets large.
 */
import { Inject, Injectable } from "@nestjs/common";
import type { AdminEngagement } from "@octonote/shared";
import { sql, type SQL } from "drizzle-orm";
import { Database, DRIZZLE } from "../db/database.module";
import { ITEM_SOURCES, staffFilter } from "./admin-metrics.service";

/** How far back activity is read. */
const WINDOW_DAYS = 182;
const WEEKS = 12;
const TOP = 25;
const SOURCES = ["web", "mobile", "cli", "mcp"] as const;

export interface EngagementPerson {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  /** UTC sign-up day. */
  signupDay: string;
}

export interface EngagementInput {
  today: string;
  trackingSince: string;
  people: EngagementPerson[];
  /** Distinct active days per person (any order). */
  days: Map<string, string[]>;
  /** Apps each person used in the last 30 days. */
  sources30: Map<string, Set<string>>;
  /** People who made a note, canvas, project or notebook within a day of signing up. */
  createdFirstDay: Set<string>;
}

type Row = Record<string, unknown>;

@Injectable()
export class AdminEngagementService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async engagement(excludeStaff = false, now = new Date()): Promise<AdminEngagement> {
    const today = utcDay(now);
    const f = staffFilter(excludeStaff);
    const [first] = await this.rows(sql`select min(day)::text as day from activity_days`);
    const trackingSince = first?.day ? String(first.day).slice(0, 10) : today;
    const windowStart = maxDay(trackingSince, addDays(today, -WINDOW_DAYS));
    const monthAgo = addDays(today, -29);

    const people = (
      await this.rows(sql`
        select id, name, email, created_at, (created_at at time zone 'UTC')::date::text as signup_day
        from users where true${f.user}`)
    ).map((r) => ({
      id: String(r.id),
      name: String(r.name ?? ""),
      email: String(r.email ?? ""),
      createdAt: toIso(r.created_at),
      signupDay: String(r.signup_day).slice(0, 10),
    }));

    const days = new Map<string, string[]>();
    for (const r of await this.rows(sql`
      select user_id, day::text as day from activity_days
      where day >= ${windowStart}::date${f.userId} group by 1, 2`)) {
      const id = String(r.user_id);
      (days.get(id) ?? days.set(id, []).get(id)!).push(String(r.day).slice(0, 10));
    }

    const sources30 = new Map<string, Set<string>>();
    for (const r of await this.rows(sql`
      select distinct user_id, source from activity_days where day >= ${monthAgo}::date${f.userId}`)) {
      const id = String(r.user_id);
      (sources30.get(id) ?? sources30.set(id, new Set()).get(id)!).add(String(r.source));
    }

    // Anything they made within a day of signing up, including what they later deleted.
    const firstDay = await this.rows(sql`
      select distinct t.created_by_user_id as id from (
        select created_by_user_id, created_at from pages
        union all select created_by_user_id, created_at from canvases
        union all select created_by_user_id, created_at from projects
        union all select created_by_user_id, created_at from notebooks
      ) t join users u on u.id = t.created_by_user_id
      where t.created_at < u.created_at + interval '1 day'`);
    const createdFirstDay = new Set(firstDay.map((r) => String(r.id)));

    const result = engagementFrom({ today, trackingSince, people, days, sources30, createdFirstDay });
    const counts = await this.itemCounts(result.top.map((t) => t.id));
    return {
      ...result,
      generatedAt: now.toISOString(),
      excludeStaff,
      top: result.top.map((t) => ({ ...t, items: counts.get(t.id) ?? 0 })),
    };
  }

  /** Live standalone items each person made (as on the Overview). */
  private async itemCounts(ids: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!ids.length) return out;
    const list = sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    );
    const parts = Object.values(ITEM_SOURCES).map(
      ({ table, live }) =>
        sql`select created_by_user_id as id from ${sql.raw(table)} where ${sql.raw(live)} and created_by_user_id in (${list})`,
    );
    const rows = await this.rows(sql`select id, count(*)::int as n from (${sql.join(parts, sql` union all `)}) t group by id`);
    for (const r of rows) out.set(String(r.id), Number(r.n) || 0);
    return out;
  }

  private async rows(query: SQL): Promise<Row[]> {
    const res = (await this.db.execute(query)) as unknown;
    return (Array.isArray(res) ? res : ((res as { rows?: Row[] }).rows ?? [])) as Row[];
  }
}

/** The dashboard's numbers from people and their active days. Pure, for tests. */
export function engagementFrom(input: EngagementInput): Omit<AdminEngagement, "generatedAt" | "excludeStaff"> {
  const { today, trackingSince, people, sources30, createdFirstDay } = input;
  const t = dayNum(today);
  const days = new Map<string, number[]>();
  for (const p of people) {
    const list = input.days.get(p.id);
    if (list?.length) days.set(p.id, [...new Set(list.map(dayNum))].sort((a, b) => a - b));
  }
  const inLast = (id: string, n: number) => (days.get(id) ?? []).filter((d) => d > t - n && d <= t).length;

  // --- Stickiness --------------------------------------------------------------
  const month = people.map((p) => ({ p, n: inLast(p.id, 30) })).filter((x) => x.n > 0);
  const activeMonth = month.length;
  const activeWeek = people.filter((p) => inLast(p.id, 7) > 0).length;
  const dauSum = month.reduce((s, x) => s + x.n, 0);
  const trackedDays = Math.min(30, t - dayNum(trackingSince) + 1);
  const avgDailyActive = trackedDays > 0 ? dauSum / trackedDays : 0;
  const counts30 = month.map((x) => x.n).sort((a, b) => a - b);

  const gaps: number[] = [];
  for (const list of days.values()) {
    const recent = list.filter((d) => d > t - 90);
    for (let i = 1; i < recent.length; i++) gaps.push(recent[i]! - recent[i - 1]!);
  }

  // Only people who signed up once tracking ran have a full history.
  const tracked = people.filter((p) => p.signupDay >= trackingSince);
  const cameBackAfter = (p: EngagementPerson, n: number) => (days.get(p.id) ?? []).some((d) => d >= dayNum(p.signupDay) + n);
  const returnedWeekOne = (p: EngagementPerson) =>
    (days.get(p.id) ?? []).some((d) => d > dayNum(p.signupDay) && d <= dayNum(p.signupDay) + 7);
  const atLeast = (n: number) => tracked.filter((p) => dayNum(p.signupDay) <= t - n);

  const oneDayAgo = atLeast(1);
  const summary: AdminEngagement["summary"] = {
    activeWeek,
    activeMonth,
    avgDailyActive: round1(avgDailyActive),
    stickiness: activeMonth ? avgDailyActive / activeMonth : 0,
    weeklyStickiness: activeMonth ? activeWeek / activeMonth : 0,
    returningMonth: month.filter((x) => x.n >= 2).length,
    avgActiveDays: activeMonth ? round1(dauSum / activeMonth) : 0,
    medianActiveDays: median(counts30) ?? 0,
    medianGapDays: median(gaps.sort((a, b) => a - b)),
    neverReturned: { cohort: oneDayAgo.length, n: oneDayAgo.filter((p) => !cameBackAfter(p, 1)).length },
  };

  // --- How often -----------------------------------------------------------------
  const buckets: { label: string; min: number; max: number }[] = [
    { label: "1 day", min: 1, max: 1 },
    { label: "2 days", min: 2, max: 2 },
    { label: "3–4 days", min: 3, max: 4 },
    { label: "5–9 days", min: 5, max: 9 },
    { label: "10–19 days", min: 10, max: 19 },
    { label: "20+ days", min: 20, max: Infinity },
  ];
  const allCounts = [...days.values()].map((l) => l.length);
  const frequency = buckets.map((b) => ({
    label: b.label,
    month: counts30.filter((n) => n >= b.min && n <= b.max).length,
    allTime: allCounts.filter((n) => n >= b.min && n <= b.max).length,
  }));

  const returnCurve = [
    { label: "Came back at all", afterDays: 1 },
    { label: "After 3 days", afterDays: 3 },
    { label: "After a week", afterDays: 7 },
    { label: "After 2 weeks", afterDays: 14 },
    { label: "After 30 days", afterDays: 30 },
  ].map((c) => {
    const eligible = atLeast(c.afterDays);
    return { ...c, eligible: eligible.length, returned: eligible.filter((p) => cameBackAfter(p, c.afterDays)).length };
  });

  // --- Weeks -------------------------------------------------------------------
  const thisWeek = monday(t);
  const firstWeek = Math.max(monday(dayNum(trackingSince)), thisWeek - 7 * (WEEKS - 1));
  const activeIn = (id: string, w: number) => (days.get(id) ?? []).some((d) => d >= w && d < w + 7);
  const weeks: AdminEngagement["weeks"] = [];
  for (let w = firstWeek; w <= thisWeek; w += 7) {
    const row = { week: dayStr(w), active: 0, new: 0, retained: 0, resurrected: 0, churned: 0 };
    for (const p of people) {
      const now = activeIn(p.id, w);
      const before = w - 7 >= monday(dayNum(trackingSince)) && activeIn(p.id, w - 7);
      if (now) {
        row.active++;
        if (monday(dayNum(p.signupDay)) === w) row.new++;
        else if (before) row.retained++;
        else row.resurrected++;
      } else if (before) row.churned++;
    }
    weeks.push(row);
  }

  // --- Cohorts -----------------------------------------------------------------
  const cohorts: AdminEngagement["cohorts"] = [];
  for (let w = firstWeek; w <= thisWeek; w += 7) {
    const members = tracked.filter((p) => monday(dayNum(p.signupDay)) === w);
    if (!members.length) continue;
    const reached = Math.floor((thisWeek - w) / 7);
    cohorts.push({
      week: dayStr(w),
      size: members.length,
      active: Array.from({ length: WEEKS }, (_, k) =>
        k > reached ? null : members.filter((p) => activeIn(p.id, w + 7 * k)).length,
      ),
    });
  }

  // --- Activation --------------------------------------------------------------
  const weekAgo = atLeast(7);
  const split = (made: boolean) => {
    const group = weekAgo.filter((p) => createdFirstDay.has(p.id) === made);
    return { cohort: group.length, returned: group.filter(returnedWeekOne).length };
  };

  const bySource = SOURCES.map((source) => {
    const ids = month.filter((x) => sources30.get(x.p.id)?.has(source));
    return { source, users: ids.length, returning: ids.filter((x) => x.n >= 2).length };
  }).filter((s) => s.users > 0 || s.source !== "mcp");

  const top = month
    .sort((a, b) => b.n - a.n || (days.get(b.p.id)!.length - days.get(a.p.id)!.length))
    .slice(0, TOP)
    .map(({ p, n }) => {
      const list = days.get(p.id)!;
      return {
        id: p.id,
        name: p.name,
        email: p.email,
        createdAt: p.createdAt,
        activeDays30: n,
        activeDaysAll: list.length,
        lastActive: dayStr(list[list.length - 1]!),
        items: 0,
        sources: [...(sources30.get(p.id) ?? [])].sort(),
      };
    });

  return {
    trackingSince,
    summary,
    frequency,
    returnCurve,
    weeks,
    cohorts,
    activation: { created: split(true), didNot: split(false) },
    bySource,
    top,
  };
}

const DAY = 86_400_000;
const dayNum = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY);
const dayStr = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
/** The Monday of that day's week (day numbers start on a Thursday). */
const monday = (n: number) => n - ((n + 3) % 7);
const utcDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => dayStr(dayNum(day) + n);
const maxDay = (a: string, b: string) => (a > b ? a : b);
const round1 = (n: number) => Math.round(n * 10) / 10;
const toIso = (v: unknown) => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

function median(sorted: number[]): number | null {
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
