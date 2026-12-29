import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { api, type Account, type Device } from "@/api";
import { runBatch, type Result, type Task } from "@/features/accounts/batch";
import { reloadAlerts, useAlerts } from "./alerts";
import { setupApi, type SetupStatus } from "@/setup/api";
import { useLiveJobs } from "./live";

type Batch = { controller: AbortController; tasks: Task[]; task: Task; index: number; stopping: boolean };
function useFleetState() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const { alerts, error: alertError, loading: checking } = useAlerts();
  const live = useLiveJobs();
  const [setupError, setSetupError] = useState("");
  const [setup, setSetup] = useState<SetupStatus | null>(null);
  const refreshSetup = useCallback(async () => {
    try {
      setSetup(await setupApi.status());
      setSetupError("");
    } catch (e) {
      setSetupError(String(e));
    }
  }, []);
  useEffect(() => {
    void refreshSetup();
  }, [refreshSetup]);
  const missingTools = setup?.tools.filter((t) => !t.ok && !t.optional).length ?? 0;
  const adbMissing = setup?.tools.some((t) => t.id === "adb" && !t.ok) ?? false;

  const runs = useRef(new Set<Batch>());
  const [active, setActive] = useState<Batch[]>([]);
  const syncRuns = () => setActive(Array.from(runs.current, (b) => ({ ...b })));
  const reserved = (serial: string) =>
    Array.from(runs.current).some((b) => b.tasks.slice(b.index).some((t) => t.serial === serial));
  const [results, setResults] = useState<Result[]>([]);
  const [revision, setRevision] = useState(0);
  const [progress, setProgress] = useState<Record<string, string>>({});
  function report(serial: string, message: string) {
    setProgress((p) => ({ ...p, [serial]: message }));
  }
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++generation.current;
    try {
      const [phones, users] = await Promise.allSettled([adbMissing ? [] : api.listDevices(), api.listAccounts()]);
      if (id !== generation.current) return;
      if (phones.status === "fulfilled") setDevices(phones.value);
      if (users.status === "fulfilled") setAccounts(users.value);
      setError([phones, users].flatMap((r) => (r.status === "rejected" ? [String(r.reason)] : [])).join(" "));
    } finally {
      if (id === generation.current) setLoading(false);
    }
  }, [adbMissing]);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      await refresh();
      if (alive) timer = setTimeout(poll, 5000);
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
      generation.current++;
    };
  }, [refresh]);

  async function run(tasks: Task[]) {
    if (!tasks.length) return;
    if (tasks.some((t) => reserved(t.serial))) {
      toast.error("A selected phone is busy");
      return;
    }
    const batch: Batch = { tasks, controller: new AbortController(), index: 0, task: tasks[0], stopping: false };
    runs.current.add(batch);
    setResults((prev) => prev.filter((r) => !tasks.includes(r.task)));
    try {
      await runBatch(
        tasks,
        batch.controller.signal,
        (task, index) => {
          batch.task = task;
          batch.index = index;
          syncRuns();
        },
        (result) => {
          // Content jobs may capture media or credentials. Never keep their closures in history.
          const entry = result.task.content ? { ...result, task: { ...result.task, run: async () => null } } : result;
          setResults((prev) => [...prev, entry]);
          if (result.task.content) setRevision((v) => v + 1);
          report(result.task.serial, "");
          if (result.failed) void reloadAlerts();
        },
      );
    } finally {
      runs.current.delete(batch);
      syncRuns();
      void refresh();
    }
  }
  async function stop(serial: string) {
    const batch = Array.from(runs.current).find((b) => b.task.serial === serial);
    if (batch?.stopping || batch?.task.content) return;
    if (batch) {
      batch.stopping = true;
      batch.controller.abort();
      syncRuns();
    }
    try {
      await api.stopJob(serial);
    } catch (e) {
      toast.error(String(e));
    } finally {
      if (batch) {
        batch.stopping = false;
        syncRuns();
      }
    }
  }
  const holds = alerts.filter((a) => !a.resolvedAt);
  const holdFor = (serial: string) => holds.find((a) => a.serial === serial);
  const phoneName = (serial: string) => {
    const d = devices.find((d) => d.serial === serial);
    return d?.name ?? d?.model ?? serial;
  };
  return {
    setup,
    setupError,
    refreshSetup,
    missingTools,
    devices,
    accounts,
    loading,
    error: error || alertError || live.error,
    checking: checking || live.checking,
    refresh,
    jobs: live.jobs,
    holds,
    holdFor,
    phoneName,
    active,
    canStop: (serial: string) => !active.some((b) => b.task.serial === serial && (b.task.content || b.stopping)),
    stopLabel: (serial: string) =>
      active.some((b) => b.task.serial === serial && b.tasks.length > 1) ? "Stop batch" : "Stop job",
    reserved,
    revision,
    report,
    progress,
    run,
    results,

    stop,
    dismiss: () => {
      setResults([]);
    },
  };
}
const Fleet = createContext<ReturnType<typeof useFleetState> | null>(null);
export function FleetProvider({ children }: { children: ReactNode }) {
  const value = useFleetState();
  return <Fleet.Provider value={value}>{children}</Fleet.Provider>;
}
export function useFleet() {
  const fleet = useContext(Fleet);
  if (!fleet) throw new Error("Missing FleetProvider");
  return fleet;
}
