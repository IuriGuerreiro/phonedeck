import type { Account, Device, Alert, LiveJob } from "../../api.ts";

export function availability(
  a: Account,
  device: Device | undefined,
  hold: Alert | undefined,
  job: LiveJob | undefined,
  reserved = false,
) {
  if (hold)
    return {
      state: "attention",
      reason: hold.kind === "logged_out" && hold.accountId === a.id ? "Sign in needed" : "Phone on hold",
    } as const;
  if (device?.state !== "device")
    return {
      state: "offline",
      reason:
        device?.state === "unauthorized"
          ? "Allow USB access"
          : device?.state === "no permissions"
            ? "Check setup"
            : "Disconnected",
    } as const;
  if (job)
    return {
      state: "busy",
      reason: job.username === a.username && job.action === "warmup" ? "Warming up" : "Phone busy",
    } as const;
  if (reserved) return { state: "busy", reason: "Phone reserved" } as const;
  if (a.status !== "ok") return { state: "attention", reason: "Check account" } as const;
  return { state: "ready", reason: "Ready" } as const;
}

export type Task = { label: string; serial: string; content?: boolean; run: () => Promise<string | null> };
export type Result = { task: Task; message: string; failed: boolean; stopped?: boolean };

// Check cancellation between every phone and platform, including after a failed job.
export async function runBatch(
  tasks: Task[],
  signal: AbortSignal,
  start: (task: Task, index: number) => void,
  finish: (result: Result) => void,
) {
  for (const [i, task] of tasks.entries()) {
    if (signal.aborted) break;
    start(task, i);
    try {
      const message = await task.run();
      if (message === null || signal.aborted) {
        finish({ task, message: "Stopped", failed: false, stopped: true });
        break;
      }
      finish({ task, message, failed: false });
    } catch (e) {
      finish({ task, message: String(e), failed: !signal.aborted, stopped: signal.aborted });
    }
  }
}
