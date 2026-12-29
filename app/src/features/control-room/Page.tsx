// Control room: every phone side by side, with its live screen and what it's doing.
import { useEffect, useState } from "react";
import { ChevronRight, Pause, Play, Square } from "lucide-react";

import { BatteryLevel } from "@/components/shared/BatteryLevel";
import { useFleet } from "@/data/Fleet";
import { usePreference } from "@/lib/preferences";
import { PhoneStatus, HoldNotice } from "../devices/PhoneStatus";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { deviceLabel, isReady, type Device } from "@/data/devices";
import { elapsed, liveJobText, useDeviceStats, type LiveJob } from "@/data/live";
import type { ScreenSize } from "../devices/LiveScreen";
import { MirrorScreen } from "../devices/MirrorScreen";

export default function ControlRoomPage() {
  const { devices, loading, jobs } = useFleet();
  const [paused, setPaused] = useState(false);
  const [savedSize, setSize] = usePreference("screenSize", "md");
  const size = savedSize === "sm" || savedSize === "lg" ? savedSize : "md";
  // Unplugged phones seen before aren't interesting here.
  const shown = devices.filter((d) => d.state !== "disconnected");
  const busy = shown.filter((d) => jobs[d.serial]).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm text-muted-foreground">
            {paused ? "Screens paused. Jobs keep running." : busy + " of " + shown.length + " phones running jobs"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {(["sm", "md", "lg"] as const).map((s) => (
            <Button key={s} size="sm" variant={size === s ? "secondary" : "ghost"} onClick={() => setSize(s)}>
              {{ sm: "Small", md: "Medium", lg: "Large" }[s]}
            </Button>
          ))}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setPaused(!paused)}
            title="Disconnects the live screens; jobs keep running"
          >
            {paused ? <Play /> : <Pause />} {paused ? "Resume screens" : "Pause screens"}
          </Button>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No phones connected. Plug one in with USB debugging on.</p>
      ) : (
        <div className="flex flex-wrap gap-4">
          {shown.map((d) => (
            <PhoneTile key={d.serial} device={d} job={jobs[d.serial]} paused={paused} size={size} />
          ))}
        </div>
      )}
    </div>
  );
}

function PhoneTile({
  device: d,
  job,
  paused,
  size,
}: {
  device: Device;
  job?: LiveJob;
  paused: boolean;
  size: ScreenSize;
}) {
  const ready = isReady(d);
  const stats = useDeviceStats(d.serial, ready, 60_000);
  // Re-render every second so the elapsed time ticks.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!job) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [job]);

  const { stop, canStop, stopLabel, holdFor } = useFleet();

  return (
    <Card className="w-fit max-w-full">
      <CardContent className="flex flex-col items-center gap-2">
        <div className="flex w-full items-center justify-between gap-2">
          <span className="truncate text-sm font-medium">{deviceLabel(d)}</span>
          <PhoneStatus device={d} />
        </div>
        <HoldNotice serial={d.serial} />
        <MirrorScreen serial={d.serial} ready={ready} paused={paused} size={size} />
        <div className="flex w-full flex-col gap-1 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 font-medium">
              {job && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary" />}
              <span className="truncate">{holdFor(d.serial) ? "On hold" : liveJobText(job)}</span>
            </span>
            {job && <span className="shrink-0 text-muted-foreground tabular-nums">{elapsed(job, now)}</span>}
          </div>
          {job?.progress && (
            <span className="line-clamp-2 text-muted-foreground" title={job.progress}>
              {job.progress}
            </span>
          )}
          <div className="flex items-center justify-between gap-2">
            {stats?.battery != null ? (
              <BatteryLevel level={stats.battery} charging={stats.charging} className="text-muted-foreground" />
            ) : (
              <span />
            )}
            <div className="flex gap-1">
              {job && (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  disabled={!canStop(d.serial)}
                  title={stopLabel(d.serial)}
                  onClick={() => stop(d.serial)}
                >
                  <Square />
                </Button>
              )}
              <Button
                size="icon-xs"
                variant="ghost"
                title="Device details"
                nativeButton={false}
                render={<a href={`#devices/${encodeURIComponent(d.serial)}`} />}
              >
                <ChevronRight />
              </Button>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
