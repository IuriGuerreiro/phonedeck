import { useState } from "react";
import { Activity, ArrowUpRight, CheckCircle2, CircleAlert, Search, Square, X } from "lucide-react";
import { useFleet } from "@/data/Fleet";
import { isReady } from "@/data/devices";
import { liveJobText } from "@/data/live";
import { features } from "@/features";
import { useSettings } from "@/settings/SettingsContext";
import { settingsSections } from "@/settings/sections";
import { accountName, platformLabel } from "@/data/platforms";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog } from "./shared/Dialog";

export function SearchDialog({ close }: { close: () => void }) {
  const { devices, accounts, phoneName } = useFleet();
  const { openSettings } = useSettings();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const items = [
    ...features.map((f) => ({ label: f.label, hint: "Page", go: () => (location.hash = f.id) })),
    ...settingsSections.map((s) => ({ label: s.label, hint: "Settings", go: () => openSettings(s.id) })),
    { label: "Live screens", hint: "Control room", go: () => (location.hash = "control-room") },
    { label: "Connect a phone", hint: "Setup", go: () => (location.hash = "setup/phones") },
    { label: "Sync accounts", hint: "Review sync", go: () => (location.hash = "accounts/sync") },
    { label: "Create a post", hint: "Posting", go: () => (location.hash = "posting") },
    ...devices.map((d) => ({
      label: phoneName(d.serial),
      hint: d.serial,
      go: () => (location.hash = "devices/" + encodeURIComponent(d.serial)),
    })),
    ...accounts.map((a) => ({
      label: accountName(a),
      hint: platformLabel(a.platform) + " · " + phoneName(a.serial),
      go: () => (location.hash = "accounts/" + a.id),
    })),
  ].filter((i) => (i.label + " " + i.hint).toLowerCase().includes(query.trim().toLowerCase()));
  function choose(index: number) {
    if (items[index]) {
      close();
      items[index].go();
    }
  }
  return (
    <Dialog title="Quick search" close={close}>
      <div className="relative">
        <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
        <Input
          data-focus
          aria-label="Search TapFleet"
          className="h-9 pl-9"
          placeholder="Find a phone, account, page or action"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") choose(selected);
            if (items.length && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
              e.preventDefault();
              const i = (selected + (e.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
              setSelected(i);
              document.getElementById("match-" + i)?.scrollIntoView({ block: "nearest" });
            }
          }}
        />
      </div>
      <div className="max-h-[45dvh] overflow-y-auto">
        {!items.length && <p>No results. Try a different name.</p>}
        {items.map((i, n) => (
          <button
            id={"match-" + n}
            key={n}
            className={
              "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-muted " +
              (selected === n ? "bg-secondary text-secondary-foreground" : "")
            }
            onClick={() => choose(n)}
          >
            <span className="min-w-0 flex-1 truncate font-medium">{i.label}</span>
            <span className="max-w-1/2 truncate text-xs text-muted-foreground">{i.hint}</span>
            <ArrowUpRight className="size-3.5" />
          </button>
        ))}
      </div>
    </Dialog>
  );
}

export function JobPanel() {
  const {
    active,
    progress,
    reserved,
    jobs,
    stop,
    results,
    dismiss,
    run,
    phoneName,
    devices,
    holdFor,
    error,
    checking,
  } = useFleet();
  const [show, setShow] = useState(false);
  const others = Object.values(jobs).filter((j) => !active.some((b) => b.task.serial === j.serial));
  const current = active[0];
  const failed = results.filter((r) => r.failed);
  const stopped = results.filter((r) => r.stopped).length;
  const retryable = failed.filter(
    ({ task: t }) =>
      !t.content &&
      !reserved(t.serial) &&
      !holdFor(t.serial) &&
      !jobs[t.serial] &&
      isReady(devices.find((d) => d.serial === t.serial)),
  );
  const count = others.length + active.length;
  if (!count && !results.length) return null;
  return (
    <div className="rounded-xl border bg-card px-3 py-2 text-sm shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Activity className="size-4 text-primary" />
        <button
          className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 text-left"
          aria-expanded={show}
          onClick={() => setShow(!show)}
        >
          {count > 0 && <span className="font-medium">{count} running</span>}
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {current
              ? current.index +
                1 +
                "/" +
                current.tasks.length +
                " · " +
                (progress[current.task.serial] || current.task.label)
              : others.length
                ? liveJobText(others[0])
                : null}
          </span>
          {!current && results.length > 0 && (
            <span role="status" className={failed.length || stopped ? "text-warning" : "text-success"}>
              Results · {results.length - failed.length - stopped} succeeded · {stopped} stopped · {failed.length}{" "}
              failed
            </span>
          )}
        </button>
        {current && !current.task.content && active.length === 1 && (
          <Button size="sm" variant="outline" disabled={current.stopping} onClick={() => stop(current.task.serial)}>
            <Square />
            {current.stopping ? "Stopping…" : "Stop batch"}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => setShow(!show)}>
          {show ? "Hide" : "Details"}
        </Button>
        {!current && !!results.length && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Dismiss results"
            onClick={() => {
              dismiss();
              setShow(false);
            }}
          >
            <X />
          </Button>
        )}
      </div>
      {show && (
        <div className="mt-2 max-h-64 divide-y overflow-auto border-t">
          {active.map((b) => (
            <div key={b.task.serial} className="flex items-center gap-2 py-2">
              <span className="flex-1">
                {b.index + 1}/{b.tasks.length} · {b.task.label}{" "}
                {progress[b.task.serial] || jobs[b.task.serial]?.progress}
              </span>
              {active.length > 1 && !b.task.content && (
                <Button size="sm" disabled={b.stopping} onClick={() => stop(b.task.serial)}>
                  Stop batch
                </Button>
              )}
            </div>
          ))}
          {others.map((j) => (
            <div key={j.runId} className="flex items-center gap-2 py-2">
              <a className="flex-1" href={"#devices/" + encodeURIComponent(j.serial)}>
                {phoneName(j.serial)} · {liveJobText(j)}
                <p className="text-xs text-muted-foreground">{j.progress}</p>
              </a>
              <Button variant="outline" size="sm" onClick={() => stop(j.serial)}>
                <Square />
                Stop
              </Button>
            </div>
          ))}
          {results.map((r, i) => (
            <div key={i} className="flex items-start gap-2 py-2">
              {r.failed || r.stopped ? (
                <CircleAlert className="size-4 shrink-0 text-destructive" />
              ) : (
                <CheckCircle2 className="size-4 shrink-0 text-success" />
              )}
              <div className="min-w-0 flex-1 break-words">
                {r.task.label}
                <p className="text-xs text-muted-foreground">{r.message}</p>
              </div>
              {r.failed && !r.task.content && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={"Retry " + r.task.label}
                  disabled={!retryable.includes(r) || !!error || checking}
                  onClick={() => run([r.task])}
                >
                  Retry
                </Button>
              )}
            </div>
          ))}
          {retryable.length > 1 && (
            <Button size="sm" disabled={!!error || checking} onClick={() => run(retryable.map((r) => r.task))}>
              Retry available ({retryable.length})
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
