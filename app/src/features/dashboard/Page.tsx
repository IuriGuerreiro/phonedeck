// Home page: the state of everything at a glance.
import { useEffect, useState } from "react";
import { Bell, CalendarClock, Unplug, Flame, Moon, ShieldCheck, Smartphone } from "lucide-react";

import { BarChart } from "@/components/shared/charts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { parseTime, timeAgo } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useAlerts } from "@/data/alerts";
import { api, type Group, type Schedule, type UpcomingRun } from "@/api";
import { useFleet } from "@/data/Fleet";
import { GettingStarted } from "../setup/GettingStarted";
import { accountName, platformLabel } from "@/data/platforms";
import { deviceLabel, isReady, deviceState } from "@/data/devices";
import { useSettings } from "@/settings/SettingsContext";
import { inQuietHours, useSafety } from "@/settings/safety/store";
import { ALERT_KIND, alertTitle } from "../alerts/kinds";
import { accountHealth } from "../accounts/health";
import { HealthBadge } from "../accounts/HealthBadge";
import { untilText, type PlannedRun } from "./runs";

const isToday = (time: string) => parseTime(time).toDateString() === new Date().toDateString();

export default function DashboardPage() {
  const { devices, accounts, phoneName, holdFor, holds: openAlerts, loading } = useFleet();
  const [week, setWeek] = useState<{ label: string; value: number }[]>([]);
  const [plan, setPlan] = useState<{ schedules: Schedule[]; groups: Group[]; runs: UpcomingRun[] }>({
    schedules: [],
    groups: [],
    runs: [],
  });
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const { alerts } = useAlerts();
  const safety = useSafety();
  const { openSettings } = useSettings();

  useEffect(() => {
    let alive = true;
    const load = () => {
      Promise.all([api.listSchedules(), api.listGroups(), api.upcomingRuns(8), api.warmupDays(7)]).then(
        ([schedules, groups, runs, days]) => {
          if (!alive) return;
          setWeek(
            days.map((x) => ({
              label: new Date(`${x.date}T12:00:00`).toLocaleDateString([], { weekday: "short" }),
              value: x.minutes,
            })),
          );
          setPlan({ schedules, groups, runs });
          setNow(new Date());
          setError(null);
        },
        (e) => alive && setError(String(e)),
      );
    };
    load();
    const timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  const planned: PlannedRun[] = plan.runs.map((r) => {
    const groupId = plan.schedules.find((s) => s.id === r.scheduleId)?.groupId;
    const group = plan.groups.find((g) => g.id === groupId);
    return {
      key: `${r.scheduleId}-${r.date}-${r.at}`,
      label: r.name,
      at: new Date(`${r.date}T${r.at}:00`),
      accounts: groupId == null ? accounts.length : accounts.filter((a) => group?.accountIds.includes(a.id)).length,
    };
  });

  const online = devices.filter(isReady).length;
  const warmedToday = accounts.filter((a) => a.lastWarmupAt && isToday(a.lastWarmupAt)).length;
  const offline = devices.filter(
    (d) =>
      !isReady(d) && !holdFor(d.serial) && (d.state !== "disconnected" || accounts.some((a) => a.serial === d.serial)),
  );
  const errorsToday = alerts.filter((a) => isToday(a.createdAt)).length;
  // The backend keeps a slot listed for a while after it started.
  const runs = planned.filter((r) => r.at > now).slice(0, 3);
  const next = runs[0];
  const quiet = inQuietHours(safety, now);
  const needCare = accounts
    .map((a) => ({ a, h: accountHealth(a) }))
    .filter((x) => x.h.level !== "good")
    .sort((x, y) => x.h.score - y.h.score);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-lg font-semibold">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          {now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}
        </p>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          Couldn't load: {error}
        </p>
      )}

      <GettingStarted />
      {(openAlerts.length > 0 || offline.length > 0) && (
        <Card className="gap-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bell className="size-4 text-warning" />
              Needs attention <span className="text-muted-foreground">{openAlerts.length + offline.length}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="divide-y">
            {openAlerts.slice(0, 3).map((a) => {
              const Icon = ALERT_KIND[a.kind].icon;
              return (
                <a key={a.id} href={"#alerts/" + a.id} className="flex items-center gap-3 py-2 hover:text-primary">
                  <Icon className="size-4 shrink-0 text-warning" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{alertTitle(a)}</div>
                    <p className="text-xs text-muted-foreground">
                      {phoneName(a.serial)} · Jobs on hold · {timeAgo(a.createdAt)}
                    </p>
                  </div>
                  <span className="font-medium text-primary">Review →</span>
                </a>
              );
            })}
            {openAlerts.length > 3 && (
              <a href="#alerts" className="block py-2 text-primary">
                View all {openAlerts.length} alerts →
              </a>
            )}
            {offline.slice(0, 2).map((d) => (
              <a
                key={d.serial}
                href={"#devices/" + encodeURIComponent(d.serial)}
                className="flex items-center gap-3 py-2 hover:text-primary"
              >
                <Unplug className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">
                    {deviceLabel(d)} · {deviceState(d).label}
                  </div>
                  <p className="text-xs text-muted-foreground">{deviceState(d).hint}</p>
                </div>
                <span className="font-medium text-primary">Details →</span>
              </a>
            ))}
            {offline.length > 2 && (
              <a href="#devices" className="block py-2 text-primary">
                View all devices →
              </a>
            )}
          </CardContent>
        </Card>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile icon={Smartphone} label="Devices online" value={`${online} / ${devices.length}`} href="#devices" />
        <Tile icon={Flame} label="Warmed today" value={`${warmedToday} / ${accounts.length}`} href="#accounts" />
        <Tile
          icon={Bell}
          label="Alerts"
          value={String(openAlerts.length)}
          sub={errorsToday ? `${errorsToday} today` : undefined}
          href="#alerts"
          warn={openAlerts.length > 0}
        />
        <Tile
          icon={CalendarClock}
          label="Next run"
          value={next ? next.at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—"}
          sub={next ? untilText(next.at, now) : undefined}
          href="#schedule"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Warm-up activity</CardTitle>
            <CardDescription>Last 7 days</CardDescription>
          </CardHeader>
          <CardContent>
            {week.length ? (
              <BarChart unit="min" data={week} />
            ) : (
              <p className="text-sm text-muted-foreground">Loading…</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Upcoming</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {runs.length === 0 && (
              <p className="text-sm text-muted-foreground">
                <a className="text-primary" href="#schedule">
                  Schedule a warm-up →
                </a>
              </p>
            )}
            {runs.map((r) => (
              <div key={r.key} className="flex items-start justify-between gap-3 text-sm">
                <div>
                  <div className="font-medium">{r.label}</div>
                  <div className="text-xs text-muted-foreground">
                    {dayText(r.at, now)} {r.at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} ·{" "}
                    {r.accounts} account{r.accounts === 1 ? "" : "s"}
                  </div>
                </div>
                <span className="text-xs whitespace-nowrap text-muted-foreground">{untilText(r.at, now)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Account health</CardTitle>
            <CardDescription>
              {accounts.length - needCare.length}/{accounts.length} healthy
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-1.5">
            {needCare.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {loading ? "Loading accounts…" : accounts.length ? "All accounts healthy" : "No accounts yet"}
              </p>
            ) : (
              needCare.map(({ a, h }) => (
                <a
                  key={a.id}
                  href={`#accounts/${a.id}`}
                  className="flex items-center justify-between gap-2 rounded-md p-1 text-sm hover:bg-muted"
                >
                  <span className="truncate">
                    {accountName(a)} <span className="text-xs text-muted-foreground">{platformLabel(a.platform)}</span>
                  </span>
                  <HealthBadge health={h} />
                </a>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-4" /> Safety
            </CardTitle>
            <Button variant="ghost" size="sm" onClick={() => openSettings("safety")}>
              Edit
            </Button>
          </CardHeader>
          <CardContent className="flex flex-col gap-1.5 text-sm">
            {quiet && (
              <div className="mb-1 flex items-center gap-2 rounded-md border bg-muted/50 p-2 text-xs">
                <Moon className="size-4" /> Quiet hours active until {safety.quietEnd}
              </div>
            )}
            <Row k="Likes" v={`${safety.maxLikesPerDay}/day`} />
            <Row k="Follows" v={`${safety.maxFollowsPerDay}/day`} />
            <Row k="Warm-up" v={`${safety.maxMinutesPerDay}m/day`} />
            <Row k="Quiet hours" v={safety.quietHoursOn ? `${safety.quietStart}–${safety.quietEnd}` : "Off"} />
            <Row k="Breaks" v={safety.breaksOn ? `Every ${safety.breakEveryMin}–${safety.breakEveryMax}m` : "Off"} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function dayText(at: Date, now: Date) {
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (at.toDateString() === now.toDateString()) return "Today";
  if (at.toDateString() === tomorrow.toDateString()) return "Tomorrow";
  return at.toLocaleDateString([], { weekday: "short", day: "numeric" });
}

function Tile(props: { icon: typeof Bell; label: string; value: string; sub?: string; href?: string; warn?: boolean }) {
  const body = (
    <Card className={cn("h-full", props.href && "transition-colors hover:bg-muted/50")}>
      <CardContent className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <props.icon className={cn("size-4", props.warn && "text-warning")} />
          {props.label}
        </div>
        <div className="text-2xl font-semibold tracking-tight tabular-nums">{props.value}</div>
        {props.sub && <div className="text-xs text-muted-foreground">{props.sub}</div>}
      </CardContent>
    </Card>
  );
  return props.href ? <a href={props.href}>{body}</a> : body;
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-muted-foreground">{k}</span>
      <span className="tabular-nums">{v}</span>
    </div>
  );
}
