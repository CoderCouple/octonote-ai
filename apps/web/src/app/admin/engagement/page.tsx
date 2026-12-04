"use client";

/**
 * Admin → Engagement: is Octonote sticky? Stickiness (DAU/MAU), retention
 * after sign-up, sign-up week cohorts, how often people come back, weekly
 * new / retained / resurrected / churned, first-day activation and the most
 * engaged people. From GET /admin/engagement, which reads `activity_days`:
 * a visit is a UTC day someone used any app.
 */
import type { AdminEngagement } from "@octonote/shared";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdminEngagement } from "@/features/admin/api";
import {
  errorText,
  fmtDate,
  fmtDateTime,
  fmtPercent,
  PageBody,
  PageHeader,
  Panel,
  Section,
  Stat,
  StatGrid,
} from "@/features/admin/components/ui";
import { cn } from "@/lib/utils";

/** Shared with Overview, so the switch stays the same across pages. */
const STAFF_KEY = "octonote.admin.excludeStaff";

const APP_LABEL: Record<string, string> = { web: "Web", mobile: "Mobile", cli: "CLI", mcp: "Assistants" };

const weekLabel = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

const pct = (part: number, whole: number) => (whole ? part / whole : 0);

export default function AdminEngagementPage() {
  const [excludeStaff, setExcludeStaff] = useState(true);
  const [data, setData] = useState<AdminEngagement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (localStorage.getItem(STAFF_KEY) === "0") setExcludeStaff(false);
    } catch {
      // Storage unavailable: keep the default.
    }
  }, []);

  useEffect(() => {
    let live = true;
    setError(null);
    getAdminEngagement(excludeStaff)
      .then((d) => live && setData(d))
      .catch((err) => live && setError(errorText(err)));
    return () => {
      live = false;
    };
  }, [excludeStaff]);

  function toggleStaff(on: boolean) {
    setExcludeStaff(on);
    try {
      localStorage.setItem(STAFF_KEY, on ? "1" : "0");
    } catch {
      // Not remembered; fine.
    }
  }

  return (
    <PageBody>
      <PageHeader
        title="Engagement"
        description={
          data
            ? `Is Octonote sticky? Since ${fmtDate(`${data.trackingSince}T12:00:00`)} · updated ${fmtDateTime(data.generatedAt)}`
            : "Is Octonote sticky?"
        }
      >
        <label className="text-muted-foreground inline-flex items-center gap-2 text-sm">
          <Switch checked={excludeStaff} onCheckedChange={toggleStaff} aria-label="Exclude staff" />
          Exclude staff
        </label>
      </PageHeader>
      {error ? (
        <p className="text-destructive text-sm">{error}</p>
      ) : !data || data.excludeStaff !== excludeStaff ? (
        <div className="grid min-h-[40vh] place-items-center">
          <Loader2 className="text-muted-foreground size-5 animate-spin" />
        </div>
      ) : (
        <Dashboard e={data} />
      )}
    </PageBody>
  );
}

function Dashboard({ e }: { e: AdminEngagement }) {
  const s = e.summary;
  const week = e.returnCurve.find((r) => r.afterDays === 7);
  const month = e.returnCurve.find((r) => r.afterDays === 30);
  const any = e.returnCurve.find((r) => r.afterDays === 1);
  return (
    <>
      <Section
        title="Stickiness"
        description="A visit is a day someone used Octonote on any app; several sessions on one day count once."
      >
        <Verdict e={e} />
        <StatGrid>
          <Stat
            label="DAU / MAU"
            value={`${Math.round(s.stickiness * 100)}%`}
            sub={`${s.avgDailyActive} a day of ${s.activeMonth} this month`}
          />
          <Stat
            label="Active 7 days · 30 days"
            value={`${s.activeWeek} · ${s.activeMonth}`}
            sub={`WAU / MAU ${Math.round(s.weeklyStickiness * 100)}%`}
          />
          <Stat
            label="Came back this month"
            value={fmtPercent(s.returningMonth, s.activeMonth)}
            sub={`${s.returningMonth} of ${s.activeMonth} used it on 2+ days`}
          />
          <Stat
            label="Days active per person (30 days)"
            value={s.avgActiveDays}
            sub={`median ${s.medianActiveDays}${s.medianGapDays !== null ? ` · back every ${s.medianGapDays} days` : ""}`}
          />
        </StatGrid>
      </Section>

      <Section
        title="Retention"
        description="Of people who signed up since tracking began: who came back, and how long they stayed."
      >
        <StatGrid>
          <Stat
            label="Came back after day one"
            value={any ? fmtPercent(any.returned, any.eligible) : "—"}
            sub={any ? `${any.returned} of ${any.eligible}` : undefined}
          />
          <Stat
            label="Still around after a week"
            value={week ? fmtPercent(week.returned, week.eligible) : "—"}
            sub={week ? `${week.returned} of ${week.eligible} signed up 7+ days ago` : undefined}
          />
          <Stat
            label="Still around after 30 days"
            value={month ? fmtPercent(month.returned, month.eligible) : "—"}
            sub={month ? `${month.returned} of ${month.eligible} signed up 30+ days ago` : undefined}
          />
          <Stat
            label="Never came back"
            value={fmtPercent(s.neverReturned.n, s.neverReturned.cohort)}
            sub={`${s.neverReturned.n} of ${s.neverReturned.cohort} sign-ups`}
            tone={pct(s.neverReturned.n, s.neverReturned.cohort) > 0.6 ? "warn" : undefined}
          />
        </StatGrid>
        <div className="grid gap-3 lg:grid-cols-2">
          <Panel title="Active on that day or later">
            <Bars
              rows={e.returnCurve.map((r) => ({
                label: r.label,
                value: pct(r.returned, r.eligible),
                detail: `${r.returned} / ${r.eligible}`,
              }))}
            />
          </Panel>
          <Panel title="Made something on day one → back in week one">
            <Bars
              rows={[
                {
                  label: "Made a note, canvas, project or notebook",
                  value: pct(e.activation.created.returned, e.activation.created.cohort),
                  detail: `${e.activation.created.returned} / ${e.activation.created.cohort}`,
                },
                {
                  label: "Didn't make anything",
                  value: pct(e.activation.didNot.returned, e.activation.didNot.cohort),
                  detail: `${e.activation.didNot.returned} / ${e.activation.didNot.cohort}`,
                },
              ]}
            />
            <p className="text-muted-foreground mt-3 text-xs">
              Sign-ups at least 7 days old. A big gap means getting people to make their first item is the lever.
            </p>
          </Panel>
        </div>
        <Panel title="Sign-up week cohorts: share active in each week after signing up">
          <CohortTable cohorts={e.cohorts} />
        </Panel>
      </Section>

      <Section title="How often people come back" description="Days each person used Octonote.">
        <div className="grid gap-3 lg:grid-cols-[3fr_2fr]">
          <Panel title="Active days per person">
            <Frequency rows={e.frequency} />
          </Panel>
          <Panel title="By app (30 days)">
            <dl className="grid gap-2 text-sm">
              {e.bySource.map((a) => (
                <div key={a.source} className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">{APP_LABEL[a.source] ?? a.source}</dt>
                  <dd className="text-foreground-strong tabular-nums">
                    <span className="font-medium">{a.users}</span>
                    <span className="text-muted-foreground"> people · {fmtPercent(a.returning, a.users)} on 2+ days</span>
                  </dd>
                </div>
              ))}
            </dl>
          </Panel>
        </div>
      </Section>

      <Section
        title="Weekly active people"
        description="Each week's active people by where they came from, and who dropped off (below the line). Weeks start Monday."
      >
        <Panel>
          <WeeksChart weeks={e.weeks} />
        </Panel>
      </Section>

      <Section title="Most engaged people" description="By days active in the last 30 days.">
        <TopTable rows={e.top} />
      </Section>
    </>
  );
}

/** A plain-language read of the headline numbers. */
function Verdict({ e }: { e: AdminEngagement }) {
  const s = e.summary;
  const week = e.returnCurve.find((r) => r.afterDays === 7);
  if (s.activeMonth < 10)
    return (
      <p className="text-muted-foreground text-sm">
        Fewer than 10 people were active this month, so these numbers will swing a lot. Read them person by person below.
      </p>
    );
  const dau = s.stickiness;
  const w1 = week ? pct(week.returned, week.eligible) : 0;
  const level =
    dau >= 0.25 ? "very sticky" : dau >= 0.15 ? "healthy" : dau >= 0.08 ? "used now and then" : "not sticky yet";
  return (
    <div className="bg-card rounded-lg border px-4 py-3 text-sm">
      <span className="text-foreground-strong font-medium capitalize">{level}.</span>{" "}
      <span className="text-muted-foreground">
        The typical monthly user shows up on {Math.round(dau * 30)} of 30 days (DAU/MAU {Math.round(dau * 100)}%; work tools
        sit around 10–20%, daily habits 25%+). {week && week.eligible ? `${Math.round(w1 * 100)}% of sign-ups are still around after a week` : ""}
        {week && week.eligible ? (w1 >= 0.3 ? ", which is good." : ", so most people leave in week one.") : ""}
      </span>
    </div>
  );
}

/** Horizontal bars for shares (0–1). */
function Bars({ rows }: { rows: { label: string; value: number; detail: string }[] }) {
  return (
    <ul className="grid gap-3 text-sm">
      {rows.map((r) => (
        <li key={r.label} className="grid gap-1">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-foreground truncate">{r.label}</span>
            <span className="text-foreground-strong shrink-0 tabular-nums">
              <span className="font-medium">{Math.round(r.value * 100)}%</span>
              <span className="text-muted-foreground text-xs"> {r.detail}</span>
            </span>
          </div>
          <div className="bg-muted h-2 overflow-hidden rounded-full">
            <div className="bg-foreground-strong h-full rounded-full" style={{ width: `${r.value * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function CohortTable({ cohorts }: { cohorts: AdminEngagement["cohorts"] }) {
  if (!cohorts.length) return <p className="text-muted-foreground text-sm">No sign-ups since tracking began.</p>;
  const cols = Math.max(...cohorts.map((c) => c.active.filter((v) => v !== null).length));
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0.5 text-xs tabular-nums">
        <thead>
          <tr className="text-muted-foreground">
            <th className="pr-2 text-left font-normal">Signed up</th>
            <th className="pr-2 text-right font-normal">People</th>
            {Array.from({ length: cols }, (_, k) => (
              <th key={k} className="min-w-11 text-center font-normal">
                Wk {k}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cohorts.map((c) => (
            <tr key={c.week}>
              <td className="text-foreground pr-2 whitespace-nowrap">Week of {weekLabel(c.week)}</td>
              <td className="text-foreground-strong pr-2 text-right font-medium">{c.size}</td>
              {Array.from({ length: cols }, (_, k) => {
                const n = c.active[k];
                if (n === null || n === undefined) return <td key={k} />;
                const share = pct(n, c.size);
                return (
                  <td
                    key={k}
                    title={`${n} of ${c.size}`}
                    className={cn("rounded px-1.5 py-1 text-center", share > 0.5 ? "text-background" : "text-foreground")}
                    style={{
                      background: `color-mix(in oklab, var(--foreground-strong) ${Math.round(6 + share * 84)}%, transparent)`,
                    }}
                  >
                    {Math.round(share * 100)}%
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-muted-foreground mt-2 text-xs">Week 0 is the sign-up week. Hover a cell for the count.</p>
    </div>
  );
}

function Frequency({ rows }: { rows: AdminEngagement["frequency"] }) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.month, r.allTime]));
  return (
    <div className="grid gap-2">
      <div className="text-muted-foreground flex gap-4 text-xs">
        <Legend className="bg-foreground-strong" label="Last 30 days" />
        <Legend className="bg-foreground-strong/30" label="Since tracking began" />
      </div>
      <ul className="grid gap-2 text-sm">
        {rows.map((r) => (
          <li key={r.label} className="grid grid-cols-[5.5rem_1fr] items-center gap-3">
            <span className="text-muted-foreground">{r.label}</span>
            <div className="grid gap-0.5">
              <Bar value={r.month} max={max} className="bg-foreground-strong" />
              <Bar value={r.allTime} max={max} className="bg-foreground-strong/30" />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Bar({ value, max, className }: { value: number; max: number; className: string }) {
  return (
    <div className="flex items-center gap-2">
      <div className={cn("h-2 rounded-full", className)} style={{ width: `${(value / max) * 85}%`, minWidth: value ? 4 : 0 }} />
      <span className="text-foreground-strong text-xs tabular-nums">{value}</span>
    </div>
  );
}

function Legend({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("size-2 rounded-full", className)} />
      {label}
    </span>
  );
}

const WEEK_PARTS = [
  { key: "retained", label: "Retained", className: "bg-foreground-strong" },
  { key: "resurrected", label: "Came back", className: "bg-foreground-strong/55" },
  { key: "new", label: "New", className: "bg-foreground-strong/25" },
] as const;

/** Stacked weekly bars: retained / back / new above the line, churned below. */
function WeeksChart({ weeks }: { weeks: AdminEngagement["weeks"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const up = Math.max(1, ...weeks.map((w) => w.active));
  const down = Math.max(1, ...weeks.map((w) => w.churned));
  const total = up + down;
  const H = 220;
  const active = weeks[hover ?? weeks.length - 1];
  const quick = active && active.churned ? ((active.new + active.resurrected) / active.churned).toFixed(1) : null;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="text-muted-foreground flex flex-wrap gap-4">
          {WEEK_PARTS.map((p) => (
            <Legend key={p.key} className={p.className} label={p.label} />
          ))}
          <Legend className="bg-destructive/50" label="Dropped off" />
        </div>
        {active ? (
          <span className="text-muted-foreground tabular-nums">
            Week of {weekLabel(active.week)}: <span className="text-foreground-strong font-medium">{active.active}</span>{" "}
            active · {active.retained} retained · {active.resurrected} back · {active.new} new · {active.churned} dropped
            {quick ? ` · growth ratio ${quick}` : ""}
          </span>
        ) : null}
      </div>
      <div className="flex items-stretch gap-1.5" style={{ height: H }} onMouseLeave={() => setHover(null)}>
        {weeks.map((w, i) => (
          <button
            key={w.week}
            type="button"
            className={cn("flex min-w-0 flex-1 flex-col rounded-sm", hover === i && "bg-muted")}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            aria-label={`Week of ${weekLabel(w.week)}: ${w.active} active, ${w.churned} dropped off`}
          >
            <div className="flex flex-col-reverse justify-start" style={{ height: `${(up / total) * 100}%` }}>
              {WEEK_PARTS.map((p) => (
                <div key={p.key} className={cn("w-full", p.className)} style={{ height: `${(w[p.key] / up) * 100}%` }} />
              ))}
            </div>
            <div className="bg-border h-px w-full" />
            <div style={{ height: `${(down / total) * 100}%` }}>
              <div className="bg-destructive/50 w-full" style={{ height: `${(w.churned / down) * 100}%` }} />
            </div>
          </button>
        ))}
      </div>
      <div className="text-muted-foreground flex gap-1.5 text-[11px]">
        {weeks.map((w, i) => (
          <span key={w.week} className="min-w-0 flex-1 truncate text-center">
            {i % 2 === (weeks.length - 1) % 2 ? weekLabel(w.week) : ""}
          </span>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">
        Growth ratio = (new + came back) ÷ dropped off. Above 1 the active base grows; around 4 is excellent.
      </p>
    </div>
  );
}

function TopTable({ rows }: { rows: AdminEngagement["top"] }) {
  return (
    <div className="bg-card overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4">Person</TableHead>
            <TableHead className="text-right">Days (30)</TableHead>
            <TableHead className="hidden text-right md:table-cell">Days (all)</TableHead>
            <TableHead className="hidden text-right md:table-cell">Items</TableHead>
            <TableHead className="hidden md:table-cell">Apps</TableHead>
            <TableHead className="hidden md:table-cell">Joined</TableHead>
            <TableHead className="pr-4">Last active</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={7} className="text-muted-foreground py-10 text-center text-sm">
                Nobody active in the last 30 days.
              </TableCell>
            </TableRow>
          ) : (
            rows.map((u) => (
              <TableRow key={u.id}>
                <TableCell className="pl-4">
                  <Link href={`/admin/users/${u.id}`} className="text-foreground-strong font-medium hover:underline">
                    {u.name || u.email}
                  </Link>
                  <span className="text-muted-foreground block text-xs">{u.email}</span>
                </TableCell>
                <TableCell className="text-foreground-strong text-right font-medium tabular-nums">{u.activeDays30}</TableCell>
                <TableCell className="hidden text-right tabular-nums md:table-cell">{u.activeDaysAll}</TableCell>
                <TableCell className="hidden text-right tabular-nums md:table-cell">{u.items}</TableCell>
                <TableCell className="hidden md:table-cell">
                  <span className="inline-flex flex-wrap gap-1">
                    {u.sources.map((s) => (
                      <Badge key={s} variant="outline">
                        {APP_LABEL[s] ?? s}
                      </Badge>
                    ))}
                  </span>
                </TableCell>
                <TableCell className="text-muted-foreground hidden md:table-cell">{fmtDate(u.createdAt)}</TableCell>
                <TableCell className="text-muted-foreground pr-4">{fmtDate(`${u.lastActive}T12:00:00`)}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
