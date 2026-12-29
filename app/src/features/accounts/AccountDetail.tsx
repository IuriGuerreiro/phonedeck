// One account: health, status and actions.

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowLeftRight, Flame, Smartphone } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { accountsApi } from "@/data/accounts";
import { accountName, platformLabel } from "@/data/platforms";
import { deviceLabel, isReady } from "@/data/devices";
import { api, type PlatformId, type Usage } from "@/api";
import { useSafety } from "@/settings/safety/store";
import { useGroups } from "@/data/groups";
import { useSettings } from "@/settings/SettingsContext";
import { timeAgo } from "@/lib/time";
import { toOptions, useWarmupSettings } from "@/settings/warmup/store";
import { accountHealth } from "./health";
import { HealthBadge } from "./HealthBadge";
import { useFleet } from "@/data/Fleet";
import { HoldNotice } from "../devices/PhoneStatus";

export function AccountDetail({ id }: { id: number }) {
  const { accounts, devices, jobs, reserved, holdFor, loading, run, checking, error } = useFleet();
  const account = accounts.find((a) => a.id === id);
  const device = devices.find((d) => d.serial === account?.serial);
  const { groups, error: groupsError, reload: reloadGroups } = useGroups();
  const { openSettings } = useSettings();
  const [savingGroup, setSavingGroup] = useState(false);
  const warmup = toOptions(useWarmupSettings());

  const back = (
    <Button variant="ghost" size="sm" className="self-start" nativeButton={false} render={<a href="#accounts" />}>
      <ArrowLeft /> Accounts
    </Button>
  );

  if (loading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!account)
    return (
      <div className="flex flex-col gap-3">
        {back}
        <p className="text-sm text-muted-foreground">Account not found.</p>
      </div>
    );

  const health = accountHealth(account);
  const canAct =
    !checking &&
    !error &&
    !reserved(account.serial) &&
    !jobs[account.serial] &&
    !holdFor(account.serial) &&
    isReady(device);

  return (
    <div className="flex flex-col gap-4">
      {back}
      <HoldNotice serial={account.serial} />
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex size-12 items-center justify-center rounded-full bg-muted text-lg font-semibold">
          {account.username[0]?.toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold">{accountName(account)}</h1>
          <p className="flex items-center gap-1 text-sm text-muted-foreground">
            <Smartphone className="size-3.5" />
            {device ? (
              <a href={`#devices/${encodeURIComponent(device.serial)}`} className="underline-offset-4 hover:underline">
                {deviceLabel(device)}
              </a>
            ) : (
              account.serial
            )}
            · {platformLabel(account.platform)}
          </p>
        </div>
        <HealthBadge health={health} className="text-base" />
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Groups</CardTitle>
          <Button size="sm" variant="ghost" onClick={() => openSettings("groups")}>
            Manage groups
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {groupsError && (
            <p role="alert" className="text-sm text-destructive">
              {groupsError}
            </p>
          )}
          {!groups.length && (
            <p className="text-sm text-muted-foreground">Create a group in Settings to organize this account.</p>
          )}
          <div className="flex flex-wrap gap-3">
            {groups.map((g) => (
              <label key={g.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={g.accountIds.includes(account.id)}
                  disabled={savingGroup || reserved(account.serial)}
                  onChange={async (e) => {
                    const member = e.target.checked;
                    setSavingGroup(true);
                    try {
                      await api.setGroupMember(g.id, account.id, member);
                      await reloadGroups();
                    } catch (e) {
                      toast.error(String(e));
                    } finally {
                      setSavingGroup(false);
                    }
                  }}
                />
                {g.name}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Warm-up keywords:{" "}
            {groups
              .filter((g) => g.accountIds.includes(account.id))
              .flatMap((g) => g.keywords)
              .join(", ") ||
              warmup.keywords.join(", ") ||
              "For You"}
          </p>
        </CardContent>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Health</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex items-baseline gap-2">
              <span className="text-4xl font-semibold tabular-nums">{health.score}</span>
              <span className="text-sm text-muted-foreground">/ 100</span>
            </div>
            {health.reasons.length === 0 ? (
              <p className="text-sm text-muted-foreground">No issues</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {health.reasons.map((r) => (
                  <li key={r.text} className="flex justify-between gap-2">
                    <span>{r.text}</span>
                    <span className="text-muted-foreground tabular-nums">{r.points}</span>
                  </li>
                ))}
              </ul>
            )}
            {account.status === "needs_attention" && account.note && (
              <p className="rounded-md border bg-muted/50 p-2 text-xs">{account.note}</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Flame className="size-4" /> Warm-up
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              Last warm-up: {account.lastWarmupAt ? timeAgo(account.lastWarmupAt) : "never"}
            </p>
            <TodayUsage
              serial={account.serial}
              platform={account.platform}
              username={account.username}
              refresh={String(reserved(account.serial))}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={!canAct || savingGroup || account.status !== "ok"}
                onClick={() =>
                  run([
                    {
                      label: "Warm up " + accountName(account),
                      serial: account.serial,
                      run: async () => {
                        if (await accountsApi.warmUp(account, warmup)) return null;
                        return "Warm-up finished";
                      },
                    },
                  ])
                }
              >
                <Flame /> Warm up now
              </Button>
              <Button
                variant="outline"
                disabled={!canAct || savingGroup}
                onClick={() =>
                  run([
                    {
                      label: "Switch to " + accountName(account),
                      serial: account.serial,
                      run: async () => {
                        await accountsApi.switchTo(account);
                        return "Account switched";
                      },
                    },
                  ])
                }
              >
                <ArrowLeftRight /> Switch to
              </Button>
            </div>
            {!isReady(device ?? undefined) && (
              <p className="text-xs text-muted-foreground">The phone is not connected.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** "Today: 12/45 min · 8/60 likes · 1/10 follows", against Settings → Safety. */
function TodayUsage({ serial, platform, username, refresh }: { serial: string; platform: PlatformId; username: string; refresh: string }) {
  const limits = useSafety();
  const { openSettings } = useSettings();
  const [used, setUsed] = useState<Usage | null>(null);

  useEffect(() => {
    api.usageToday(serial, platform, username).then(setUsed, () => setUsed(null));
  }, [serial, platform, username, refresh]);

  if (!used) return null;
  const part = (n: number, max: number, unit: string) => (
    <span className={n >= max ? "font-medium text-destructive" : undefined}>
      {n}/{max} {unit}
    </span>
  );
  return (
    <p className="text-sm text-muted-foreground">
      Today: {part(used.minutes, limits.maxMinutesPerDay, "min")} · {part(used.likes, limits.maxLikesPerDay, "likes")} ·{" "}
      {part(used.follows, limits.maxFollowsPerDay, "follows")}{" "}
      <button className="underline underline-offset-4" onClick={() => openSettings("safety")}>
        limits
      </button>
    </p>
  );
}
