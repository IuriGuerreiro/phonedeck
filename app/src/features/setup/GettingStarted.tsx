import { CheckCircle2, Circle, ArrowRight } from "lucide-react";
import { useFleet } from "@/data/Fleet";
import { isReady } from "@/data/devices";
import { Card, CardContent } from "@/components/ui/card";

export function GettingStarted() {
  const { accounts, devices, loading, error, setup, missingTools } = useFleet();
  if (!setup || loading || error || (!missingTools && accounts.some((a) => a.lastWarmupAt))) return null;
  const steps = [
    {
      label: "Prepare this PC",
      done: !missingTools,
      href: "#setup/pc",
      hint: "Install the required tools, then connect a phone.",
    },
    {
      label: "Connect a phone",
      done: devices.some(isReady),
      href: "#setup/phones",
      hint: "Use a USB data cable and allow USB debugging on the phone.",
    },
    {
      label: "Find accounts",
      done: accounts.length > 0,
      href: "#accounts/sync",
      hint: "Sign in to TikTok, Instagram or Facebook on your phone, then sync your accounts.",
    },
    {
      label: "First warm-up",
      done: accounts.some((a) => a.lastWarmupAt),
      href: "#accounts",
      hint: "Review the available accounts and choose which ones to warm up.",
    },
  ];
  const next = steps.find((s) => !s.done)!;
  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Get started</h2>
          <span className="text-xs text-muted-foreground">{steps.filter((s) => s.done).length} of 4 complete</span>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {steps.map((s) => (
            <a
              key={s.label}
              href={s.href}
              className={
                "flex items-center gap-2 rounded-lg p-2 text-sm " +
                (s === next ? "bg-secondary font-medium text-secondary-foreground" : "hover:bg-muted")
              }
            >
              {s.done ? <CheckCircle2 className="size-4 text-success" /> : <Circle className="size-4" />}
              {s.label}
              {s === next && <ArrowRight className="ml-auto size-4" />}
            </a>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">{next.hint}</p>
      </CardContent>
    </Card>
  );
}
