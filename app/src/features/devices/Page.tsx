// Every phone plugged into this PC.
import { useEffect, useState } from "react";
import { ChevronRight, LayoutGrid, Monitor, Check, Pencil, RefreshCw, Smartphone, X } from "lucide-react";
import { toast } from "sonner";

import { useFleet } from "@/data/Fleet";
import { useHash, usePreference } from "@/lib/preferences";
import { PhoneStatus, HoldNotice } from "./PhoneStatus";
import ControlRoom from "../control-room/Page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

import { deviceLabel, devicesApi, deviceState, isReady, type Device } from "@/data/devices";
import { DeviceDetail } from "./DeviceDetail";
import { ViewScreenButton } from "./ViewScreenButton";
import { BatteryLife } from "@/components/shared/BatteryLife";
import { BatteryLevel } from "@/components/shared/BatteryLevel";
import { liveJobText, useDeviceStats, type LiveJob } from "@/data/live";

export default function DevicesPage() {
  const hash = useHash();
  const serial = decodeURIComponent(hash.split("/")[1] ?? "");
  const [last, setLast] = usePreference("lastDevice", "");
  const [view, setView] = usePreference("deviceView", "grid");
  const { devices, accounts, loading, jobs, refresh } = useFleet();
  useEffect(() => {
    if (serial) setLast(serial);
    if (hash === "#control-room") {
      setView("live");
      location.replace("#devices");
    }
  }, [hash, setView, serial, setLast]);
  if (serial) return <DeviceDetail serial={serial} key={serial} />;
  const live = view === "live";
  const recent = devices.find((d) => d.serial === last);
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1>Devices</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {devices.filter(isReady).length} connected · {devices.length} saved
            {recent && (
              <a href={"#devices/" + encodeURIComponent(last)} className="ml-3 text-primary hover:underline">
                Reopen {deviceLabel(recent)} →
              </a>
            )}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Button variant={live ? "ghost" : "secondary"} aria-pressed={!live} onClick={() => setView("grid")}>
            <LayoutGrid />
            Grid
          </Button>
          <Button variant={live ? "secondary" : "ghost"} aria-pressed={live} onClick={() => setView("live")}>
            <Monitor />
            Live
          </Button>
          <Button variant="outline" size="icon" title="Refresh phones" onClick={() => void refresh()}>
            <RefreshCw />
          </Button>
        </div>
      </header>
      {live ? (
        <ControlRoom />
      ) : loading ? (
        <p>Scanning…</p>
      ) : devices.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center">
            <p className="mb-3">Connect a phone with a USB data cable to get started.</p>
            <Button nativeButton={false} render={<a href="#setup/phones" />}>
              Set up a phone
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-4">
          {devices.map((d) => (
            <DeviceCard
              key={d.serial}
              device={d}
              accountCount={accounts.filter((a) => a.serial === d.serial).length}
              job={jobs[d.serial]}
              onChange={refresh}
            />
          ))}
        </div>
      )}
    </>
  );
}
function DeviceCard({
  device: d,
  accountCount,
  job,
  onChange,
}: {
  device: Device;
  accountCount: number;
  job?: LiveJob;
  onChange: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(d.name ?? "");
  const state = deviceState(d);
  const { holdFor } = useFleet();
  const ready = isReady(d);
  const stats = useDeviceStats(d.serial, ready);

  async function save() {
    try {
      await devicesApi.rename(d.serial, name);
      setEditing(false);
      onChange();
    } catch (e) {
      toast.error(String(e));
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start gap-3">
        <div className="rounded-lg bg-secondary text-primary p-2">
          <Smartphone className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          {editing ? (
            <form className="flex gap-1" onSubmit={(e) => (e.preventDefault(), save())}>
              <Input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={d.model ?? d.serial}
              />
              <Button type="submit" size="icon-sm" variant="ghost" title="Save">
                <Check />
              </Button>
              <Button type="button" size="icon-sm" variant="ghost" title="Cancel" onClick={() => setEditing(false)}>
                <X />
              </Button>
            </form>
          ) : (
            <CardTitle className="flex items-center gap-1 truncate">
              <span className="truncate">{deviceLabel(d)}</span>
              <Button size="icon-xs" variant="ghost" title="Rename" onClick={() => setEditing(true)}>
                <Pencil />
              </Button>
            </CardTitle>
          )}
          <div className="truncate text-xs text-muted-foreground">{d.model ?? "Unknown model"}</div>
        </div>
        {!editing && <PhoneStatus device={d} />}
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Accounts</dt>
          <dd>
            <a
              href={"#accounts/phone/" + encodeURIComponent(d.serial)}
              className="font-medium text-primary hover:underline"
            >
              {accountCount}
            </a>
          </dd>
          {stats?.battery != null && (
            <>
              <dt className="text-muted-foreground">Battery</dt>
              <dd className="flex items-center gap-2">
                <BatteryLevel level={stats.battery} charging={stats.charging} />
                {stats.batteryTemp != null && (
                  <span className="text-muted-foreground">{stats.batteryTemp.toFixed(1)} °C</span>
                )}
              </dd>
            </>
          )}
          {stats && (stats.batteryHealth || stats.batteryCapacityMah != null) && (
            <>
              <dt className="text-muted-foreground">Battery life</dt>
              <dd>
                <BatteryLife stats={stats} model={d.model} />
              </dd>
            </>
          )}
          {ready && !holdFor(d.serial) && (
            <>
              <dt className="text-muted-foreground">Now</dt>
              <dd className="flex min-w-0 items-center gap-1.5" title={job?.progress ?? undefined}>
                {job && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary" />}
                <span className="truncate">{liveJobText(job)}</span>
              </dd>
            </>
          )}
        </dl>
        <HoldNotice serial={d.serial} />
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<a href={`#devices/${encodeURIComponent(d.serial)}`} />}
          >
            Details <ChevronRight />
          </Button>
          <ViewScreenButton device={d} />
        </div>
        {!ready && state.hint && <div className="rounded-lg border bg-muted/50 p-2 text-xs">{state.hint}</div>}
      </CardContent>
    </Card>
  );
}
