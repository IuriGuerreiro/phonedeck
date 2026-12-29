import { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  CircleCheck,
  CirclePause,
  Ellipsis,
  Flame,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Unplug,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/shared/Dialog";
import { accountsApi, type Account } from "@/data/accounts";
import { deviceLabel, isReady } from "@/data/devices";
import { useFleet } from "@/data/Fleet";
import { useGroups } from "@/data/groups";
import { PLATFORMS, accountName, platformLabel } from "@/data/platforms";
import { useHash, usePreference } from "@/lib/preferences";
import { timeAgo } from "@/lib/time";
import { useSettings } from "@/settings/SettingsContext";
import { toOptions, useWarmupSettings } from "@/settings/warmup/store";
import { inTauri } from "@/lib/bridge";
import { inQuietHours, useSafety } from "@/settings/safety/store";
import { AccountDetail } from "./AccountDetail";
import { availability, type Task } from "./batch";
import { accountHealth } from "./health";
import { HealthBadge } from "./HealthBadge";

export default function AccountsPage() {
  const hash = useHash();
  const id = Number(hash.split("/")[1]);
  return id ? <AccountDetail key={id} id={id} /> : <AccountList hash={hash} />;
}
const field = "min-w-0 max-w-full rounded-lg border bg-card p-2 text-sm";
const states = {
  ready: { color: "text-success", icon: CircleCheck },
  busy: { color: "text-primary", icon: RefreshCw },
  attention: { color: "text-warning", icon: CirclePause },
  offline: { color: "text-muted-foreground", icon: Unplug },
};
function AccountList({ hash }: { hash: string }) {
  const { devices, accounts, holdFor, jobs, loading, checking, error, run, reserved, phoneName, refresh } = useFleet();
  const { groups, error: groupsError } = useGroups();
  const { openSettings } = useSettings();
  const opts = toOptions(useWarmupSettings());
  const safety = useSafety();
  const [phone, setPhone] = usePreference("accountPhone", "");
  const [group, setGroup] = usePreference("accountGroup", "");
  const [platform, setPlatform] = usePreference("accountPlatform", "");
  const [view, setView] = usePreference("accountView", "All");
  const [query, setQuery] = usePreference("accountQuery", "");
  const [more, setMore] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [modal, setModal] = useState<"warm" | "sync" | Account | null>(null);
  const [selection, setSelection] = useState<number[]>([]);
  const [removing, setRemoving] = useState(false);
  function clear() {
    setQuery("");
    setPhone("");
    setGroup("");
    setPlatform("");
    setView("All");
  }
  useEffect(() => {
    if (hash.startsWith("#accounts/phone/")) {
      clear();
      setPhone(decodeURIComponent(hash.slice("#accounts/phone/".length)));
      location.replace("#accounts");
    } else if (hash === "#accounts/sync") {
      clear();
      setModal("sync");
      location.replace("#accounts");
    }
  }, [hash]);
  const filtered = accounts
    .filter(
      (a) =>
        (!phone || phone === a.serial) &&
        (!platform || platform === a.platform) &&
        (!group || groups.some((g) => String(g.id) === group && g.accountIds.includes(a.id))) &&
        (accountName(a) + " " + phoneName(a.serial) + " " + platformLabel(a.platform))
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .map((a) => ({
      a,
      ...availability(
        a,
        devices.find((d) => a.serial === d.serial),
        holdFor(a.serial),
        jobs[a.serial],
        reserved(a.serial),
      ),
    }));
  const views = [
    { name: "All", rows: filtered },
    { name: "Ready", rows: filtered.filter((r) => r.state === "ready") },
    { name: "Needs attention", rows: filtered.filter((r) => r.state === "offline" || r.state === "attention") },
  ];
  const visible = views.find((v) => v.name === view)?.rows ?? filtered;
  const ready = visible.filter((r) => r.state === "ready");
  const chosen = ready.filter((r) => selection.includes(r.a.id));
  const count = [phone, platform, group].filter(Boolean).length;
  const warmTask = (a: Account): Task => ({
    label: "Warm up " + accountName(a) + " · " + phoneName(a.serial),
    serial: a.serial,
    run: async () => {
      if (await accountsApi.warmUp(a, opts)) return null;
      return "Warm-up finished";
    },
  });
  const syncTasks: Task[] = devices
    .filter(
      (d) =>
        (!phone || d.serial === phone) && isReady(d) && !holdFor(d.serial) && !jobs[d.serial] && !reserved(d.serial),
    )
    .flatMap((d) =>
      PLATFORMS.filter((p) => !platform || p.id === platform).map((p) => ({
        label: deviceLabel(d) + " · " + p.label,
        serial: d.serial,
        run: async () => {
          const names = await accountsApi.sync(d.serial, p.id);
          return names.length
            ? "Found " + names.map((n) => accountName({ platform: p.id, username: n })).join(", ")
            : "No accounts found. Check that you’re signed in on this phone.";
        },
      })),
    );
  const phoneCount = new Set(accounts.map((a) => a.serial)).size;
  const locked = checking || loading || !!error;
  // The PC enforces quiet hours in its own timezone. A web client may be elsewhere.
  const quiet = inTauri && inQuietHours(safety);
  function start(tasks: Task[]) {
    setModal(null);
    void run(tasks);
  }
  async function remove(a: Account) {
    setRemoving(true);
    try {
      await accountsApi.remove(a.id);
      await refresh();
      setModal(null);
      toast.success(accountName(a) + " removed from TapFleet");
    } catch (e) {
      toast.error(String(e));
    } finally {
      setRemoving(false);
    }
  }
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1>Accounts</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {accounts.length} account{accounts.length !== 1 && "s"} on {phoneCount} phone{phoneCount !== 1 && "s"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="icon" title="Warm-up settings" variant="outline" onClick={() => openSettings("warmup")}>
            <Settings2 />
          </Button>
          <Button variant="outline" disabled={locked} onClick={() => setModal("sync")}>
            <RefreshCw />
            Sync
          </Button>
          <Button
            disabled={locked || !ready.length}
            onClick={() => {
              setSelection(ready.map((r) => r.a.id));
              setModal("warm");
            }}
          >
            <Flame />
            Review warm-up ({ready.length})
          </Button>
        </div>
      </header>
      <Card>
        <CardContent className="@container flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-40 flex-1">
              <Search className="absolute top-2 left-2.5 size-4 text-muted-foreground" />
              <Input
                type="search"
                aria-label="Search accounts"
                className="pl-8"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search account or phone"
              />
            </label>
            <Button
              variant={count || more ? "secondary" : "outline"}
              aria-expanded={more}
              onClick={() => setMore(!more)}
            >
              <SlidersHorizontal />
              Filters{count ? " (" + count + ")" : ""}
            </Button>
            <div className="flex flex-wrap gap-1">
              {views.map((v) => (
                <Button
                  size="sm"
                  key={v.name}
                  variant={view === v.name ? "secondary" : "ghost"}
                  aria-pressed={view === v.name}
                  onClick={() => setView(v.name)}
                >
                  {v.name} {v.rows.length}
                </Button>
              ))}
            </div>
          </div>
          {more && (
            <div className="grid gap-2 @lg:grid-cols-4">
              <select aria-label="Phone" className={field} value={phone} onChange={(e) => setPhone(e.target.value)}>
                <option value="">All phones</option>
                {devices.map((d) => (
                  <option key={d.serial} value={d.serial}>
                    {deviceLabel(d)}
                  </option>
                ))}
              </select>
              <select
                aria-label="Platform"
                className={field}
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
              >
                <option value="">All platforms</option>
                {PLATFORMS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <select aria-label="Group" className={field} value={group} onChange={(e) => setGroup(e.target.value)}>
                <option value="">All groups</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              <Button variant="ghost" onClick={() => openSettings("groups")}>
                Manage groups
              </Button>
            </div>
          )}
          {(!!count || query || view !== "All") && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {visible.length} of {accounts.length}
              {count > 0 ? " · " : ""}
              {[
                phone && phoneName(phone),
                platform && platformLabel(platform),
                group && (groups.find((g) => String(g.id) === group)?.name ?? "Missing group"),
              ]
                .filter(Boolean)
                .join(" · ")}
              <button className="font-medium text-primary" onClick={clear}>
                Clear filters
              </button>
            </div>
          )}
          {groupsError && (
            <p role="alert" className="text-destructive">
              {groupsError}
            </p>
          )}
          {loading ? (
            <p>Loading accounts…</p>
          ) : !visible.length ? (
            <div className="py-10 text-center text-muted-foreground">
              {accounts.length ? (
                "No accounts match your filters."
              ) : devices.some(isReady) ? (
                "Log in to TikTok, Instagram or Facebook on a phone, then choose Sync."
              ) : (
                <a className="text-primary" href="#setup/phones">
                  Connect your first phone →
                </a>
              )}
            </div>
          ) : (
            <div className="divide-y border-t">
              {visible.map(({ a, state, reason }) => {
                const hold = holdFor(a.serial);
                const Icon = states[state].icon;
                const note = hold
                  ? hold.accountId === a.id
                    ? "Phone on hold"
                    : hold.username
                      ? "Check " + accountName({ platform: hold.platform, username: hold.username })
                      : "Review alert"
                  : state === "busy"
                    ? jobs[a.serial]?.progress
                    : state === "attention"
                      ? a.note
                      : state === "offline"
                        ? "Check connection"
                        : a.lastWarmupAt
                          ? "Last run " + timeAgo(a.lastWarmupAt)
                          : "No runs yet";
                const expandedRow = expanded === a.id;
                return (
                  <div key={a.id}>
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-3 @xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto]">
                      <a href={"#accounts/" + a.id} className="flex min-w-0 items-center gap-3 hover:text-primary">
                        <span
                          className={
                            "grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold " +
                            (a.platform === "instagram"
                              ? "bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300"
                              : a.platform === "facebook"
                                ? "bg-blue-500/10 text-blue-700 dark:text-blue-300"
                                : "bg-secondary text-secondary-foreground")
                          }
                        >
                          {a.username.slice(0, 2).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate font-semibold">{accountName(a)}</div>
                          <div className="truncate text-xs text-muted-foreground">
                            {platformLabel(a.platform)} · {phoneName(a.serial)}
                          </div>
                        </div>
                      </a>
                      <div className="min-w-0 pl-12 @xl:pl-0">
                        <div
                          className={"flex items-center gap-1.5 text-xs font-medium @xl:text-sm " + states[state].color}
                        >
                          <Icon className="size-4 shrink-0" />
                          {reason}
                        </div>
                        <div
                          className="hidden truncate pl-5.5 text-xs text-muted-foreground @xl:block"
                          title={note ?? ""}
                        >
                          {note}
                        </div>
                      </div>
                      <div className="col-start-2 row-span-2 row-start-1 flex items-center justify-end gap-1 @xl:col-start-3 @xl:row-span-1 @xl:w-30">
                        {state === "ready" ? (
                          <Button variant="outline" size="sm" disabled={locked} onClick={() => start([warmTask(a)])}>
                            Warm up
                          </Button>
                        ) : (
                          <Button
                            variant={hold ? "secondary" : "outline"}
                            size="sm"
                            nativeButton={false}
                            render={
                              <a
                                href={
                                  hold
                                    ? "#alerts/" + hold.id
                                    : state === "attention"
                                      ? "#accounts/" + a.id
                                      : "#devices/" + encodeURIComponent(a.serial)
                                }
                              />
                            }
                          >
                            {hold
                              ? "Review"
                              : state === "busy"
                                ? "Progress"
                                : state === "offline"
                                  ? "Phone"
                                  : "Details"}
                          </Button>
                        )}
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={"More actions for " + accountName(a)}
                          aria-expanded={expandedRow}
                          onClick={() => setExpanded(expandedRow ? null : a.id)}
                        >
                          <Ellipsis />
                        </Button>
                      </div>
                    </div>
                    {expandedRow && (
                      <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-muted p-3 text-xs">
                        <HealthBadge health={accountHealth(a)} />
                        <span>
                          {groups
                            .filter((g) => g.accountIds.includes(a.id))
                            .map((g) => g.name)
                            .join(", ") || "No groups"}
                        </span>
                        <span>{note}</span>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={locked || state !== "ready"}
                          onClick={() =>
                            start([
                              {
                                label: "Switch to " + accountName(a),
                                serial: a.serial,
                                run: async () => {
                                  await accountsApi.switchTo(a);
                                  return "Account switched";
                                },
                              },
                            ])
                          }
                        >
                          <ArrowLeftRight />
                          Switch
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={locked || state === "busy"}
                          onClick={() => setModal(a)}
                        >
                          <Trash2 />
                          Remove
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
      {modal === "warm" && (
        <Dialog title="Review warm-up" close={() => setModal(null)}>
          <p>
            {chosen.length} selected · {opts.minutes} min each · {chosen.length * opts.minutes} min total before breaks
          </p>
          <p className="text-xs text-muted-foreground">
            Watch {opts.watchMinSec}–{opts.watchMaxSec}s · Like {Math.round(opts.likeChance * 100)}% · Follow{" "}
            {Math.round(opts.followChance * 100)}% · {opts.keywords.join(", ") || "For You"}. Group keywords and daily
            limits apply.
          </p>
          {!inTauri && safety.quietHoursOn && (
            <p className="text-xs text-muted-foreground">
              Quiet hours on the PC · {safety.quietStart}–{safety.quietEnd}
            </p>
          )}
          {quiet && (
            <p className="text-warning">Quiet hours until {safety.quietEnd}. Check Safety settings before starting.</p>
          )}
          <div className="max-h-64 divide-y overflow-auto">
            {visible.map(({ a, state, reason }) => (
              <label key={a.id} className="flex flex-wrap items-center gap-2 py-2">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  disabled={state !== "ready"}
                  checked={state === "ready" && selection.includes(a.id)}
                  onChange={(e) =>
                    setSelection(e.target.checked ? [...selection, a.id] : selection.filter((id) => id !== a.id))
                  }
                />
                <span className="flex-1">
                  {accountName(a)} · {platformLabel(a.platform)} · {phoneName(a.serial)}
                </span>
                <span className={states[state].color}>{state === "ready" ? "Ready" : "Skip · " + reason}</span>
              </label>
            ))}
          </div>
          <Button disabled={locked || !chosen.length || quiet} onClick={() => start(chosen.map((r) => warmTask(r.a)))}>
            Start warm-up ({chosen.length})
          </Button>
        </Dialog>
      )}
      {modal === "sync" && (
        <Dialog title="Sync accounts" close={() => setModal(null)}>
          <p>Find accounts signed in on available phones. Phone and platform filters apply.</p>
          <div className="max-h-60 overflow-auto">
            {syncTasks.map((t) => (
              <p className="py-1" key={t.serial + t.label}>
                {t.label}
              </p>
            ))}
          </div>
          {!syncTasks.length && (
            <p className="text-warning">No available phones. Check your connection, filters or open alerts.</p>
          )}
          <Button disabled={!syncTasks.length || locked} onClick={() => start(syncTasks)}>
            Start sync ({syncTasks.length})
          </Button>
        </Dialog>
      )}
      {modal && typeof modal === "object" && (
        <Dialog title={"Remove " + accountName(modal) + "?"} close={() => setModal(null)}>
          <p>This removes the account from TapFleet. It stays signed in on the phone.</p>
          <Button
            variant="destructive"
            disabled={removing || locked || reserved(modal.serial) || !!jobs[modal.serial]}
            onClick={() => remove(modal)}
          >
            Remove account
          </Button>
        </Dialog>
      )}
    </>
  );
}
