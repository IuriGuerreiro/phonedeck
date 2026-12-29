import { Badge } from "@/components/ui/badge";
import { useFleet } from "@/data/Fleet";
import { deviceState, isReady, type Device } from "@/data/devices";
import { alertTitle } from "../alerts/kinds";

export function PhoneStatus({ device }: { device: Device }) {
  const { holdFor, jobs, checking, error } = useFleet();
  const hold = holdFor(device.serial);
  if (hold)
    return (
      <a href={"#alerts/" + hold.id} title={alertTitle(hold)}>
        <Badge variant="attention">On hold</Badge>
      </a>
    );
  if (!isReady(device))
    return (
      <Badge variant={device.state === "disconnected" ? "offline" : "attention"}>{deviceState(device).label}</Badge>
    );
  if (checking || error) return <Badge variant="offline">{checking ? "Checking…" : "Unknown"}</Badge>;
  return jobs[device.serial] ? <Badge variant="running">Running</Badge> : <Badge variant="ready">Ready</Badge>;
}
export function HoldNotice({ serial }: { serial: string }) {
  const { holdFor } = useFleet();
  const hold = holdFor(serial);
  return hold ? (
    <a
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning"
      href={"#alerts/" + hold.id}
    >
      <span>{alertTitle(hold)} · Jobs paused</span>
      <strong>Review →</strong>
    </a>
  ) : null;
}
