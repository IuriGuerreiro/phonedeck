import { FleetProvider, useFleet } from "@/data/Fleet";
import { JobPanel, SearchDialog } from "@/components/FleetTools";
import { usePreference } from "@/lib/preferences";
import { Suspense, useEffect, useState } from "react";
import { Menu, Moon, PanelLeft, Search, RotateCcw, Settings, Sun, X } from "lucide-react";

import { api, type WorkerStatus } from "@/api";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { features, type Feature } from "@/features";
import { setTheme, useResolvedTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { SettingsProvider, useSettings } from "@/settings/SettingsContext";
import { reloadAlerts } from "@/data/alerts";
import { TapFleetLogo } from "@/components/TapFleetLogo";
import { WebAuthGate } from "@/components/WebAuthGate";

/** Opened when the hash names no page. */
const HOME = "dashboard";

/** Feature id from the hash. "#devices/R58N" opens "devices"; the page reads the rest. */
function currentHash() {
  const id = window.location.hash.slice(1).split("/")[0];
  return id === "control-room" ? "devices" : id;
}

/** Features grouped by `group`, keeping registry order. */
function groupFeatures(list: Feature[]) {
  const groups = new Map<string, Feature[]>();
  for (const f of list) groups.set(f.group, [...(groups.get(f.group) ?? []), f]);
  return [...groups];
}

export default function App() {
  return (
    <WebAuthGate>
      <SettingsProvider>
        <FleetProvider>
          <Shell />
        </FleetProvider>
      </SettingsProvider>
    </WebAuthGate>
  );
}

function Shell() {
  const { openSettings } = useSettings();
  const theme = useResolvedTheme();
  const [sidebar, setSidebar] = usePreference("sidebar", "open");
  const compact = sidebar === "compact";
  const [search, setSearch] = useState(false);
  const { error, refresh, missingTools } = useFleet();
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!document.querySelector("dialog[open], [role=dialog]")) setSearch(true);
        setMenuOpen(false);
      }
      if (e.key === "Escape") setMenuOpen(false);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  // The open page lives in the URL hash so a reload stays on it.
  const [id, setId] = useState(currentHash);
  // Small screens only: the sidebar as a slide-over menu.
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const onHash = () => {
      setId(currentHash());
      window.scrollTo(0, 0);
      setMenuOpen(false);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // First run: send the user to Setup while a required tool is missing.
  useEffect(() => {
    if (!currentHash() && missingTools) window.location.hash = "setup";
  }, [missingTools]);

  const active = features.find((f) => f.id === id) ?? features.find((f) => f.id === HOME)!;
  const Page = active.page;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground md:flex-row">
      {/* Small screens: a top bar with a menu button instead of the fixed sidebar. */}
      <header className="sticky top-0 z-30 flex items-center gap-2 border-b bg-sidebar px-3 py-2 md:hidden">
        <Button variant="ghost" size="icon-sm" aria-label="Open menu" onClick={() => setMenuOpen(true)}>
          <Menu />
        </Button>
        <TapFleetLogo className="size-5 shrink-0" />
        <div className="flex-1 truncate text-sm font-semibold">TapFleet · {active.label}</div>
        <Button variant="ghost" size="icon-sm" aria-label="Search" onClick={() => setSearch(true)}>
          <Search />
        </Button>
      </header>
      {menuOpen && <div className="fixed inset-0 z-40 bg-black/50 md:hidden" onClick={() => setMenuOpen(false)} />}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-56 shrink-0 flex-col gap-4 overflow-y-auto border-r bg-sidebar p-3",
          "md:sticky md:top-0 md:z-auto md:flex md:h-screen",
          compact && "compact-nav md:w-16",
          menuOpen ? "flex" : "hidden",
        )}
      >
        <div className="flex items-center gap-2.5 px-2 pt-1">
          <TapFleetLogo className="nav-label size-6 shrink-0 text-primary" />
          <div className="nav-label flex-1 text-base font-semibold tracking-tight">TapFleet</div>
          <Button
            className="hidden md:inline-flex"
            variant="ghost"
            size="icon-sm"
            title={compact ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setSidebar(compact ? "open" : "compact")}
          >
            <PanelLeft />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="md:hidden"
            aria-label="Close menu"
            onClick={() => setMenuOpen(false)}
          >
            <X />
          </Button>
        </div>
        <button
          title="Search (Ctrl+K)"
          aria-label="Search TapFleet"
          onClick={() => {
            setSearch(true);
            setMenuOpen(false);
          }}
          className="flex items-center gap-2 rounded-lg border bg-card px-2.5 py-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <Search className="size-4 shrink-0" />
          <span className="nav-label flex-1 text-left">Search</span>
          <kbd className="nav-label text-xs">Ctrl K</kbd>
        </button>
        {groupFeatures(features).map(([group, items]) => (
          <nav
            key={group}
            className={cn("flex flex-col gap-0.5", group === "Getting started" && !missingTools && "mt-auto")}
          >
            {(group !== "Getting started" || missingTools > 0) && (
              <div className="nav-label px-2 pb-1 text-xs font-medium text-muted-foreground">{group}</div>
            )}
            {items.map((f) => (
              <a
                key={f.id}
                href={`#${f.id}`}
                title={f.label}
                aria-label={f.label}
                aria-current={f.id === active.id ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
                className={cn(
                  "relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-sidebar-foreground hover:bg-sidebar-accent",
                  f.id === active.id && "bg-secondary font-semibold text-primary",
                )}
              >
                <f.icon className="size-4 shrink-0" />
                <span className="nav-label flex-1 truncate">{f.label}</span>
                {f.useCount && <CountBadge useCount={f.useCount} />}
              </a>
            ))}
          </nav>
        ))}
        <EngineStatus />
        <div className="nav-footer flex items-center gap-1">
          <button
            onClick={() => {
              setMenuOpen(false);
              openSettings();
            }}
            title="Settings"
            className="flex flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm text-sidebar-foreground hover:bg-sidebar-accent"
          >
            <Settings className="size-4" />
            <span className="nav-label">Settings</span>
          </button>
          <Button
            variant="ghost"
            size="icon-sm"
            title={theme === "dark" ? "Light mode" : "Dark mode"}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <Sun /> : <Moon />}
          </Button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-6">
        <div className={cn("mx-auto flex flex-col gap-4", !active.wide && "max-w-5xl")}>
          <JobPanel />
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-destructive/25 bg-destructive/5 p-3 text-sm text-destructive"
            >
              Couldn’t refresh fleet data. {error}{" "}
              <button
                className="underline"
                onClick={() => {
                  void refresh();
                  void reloadAlerts();
                }}
              >
                Retry
              </button>
            </div>
          )}
          <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
            <Page key={active.id} />
          </Suspense>
        </div>
      </main>
      {search && <SearchDialog close={() => setSearch(false)} />}
      <Toaster theme={theme} />
    </div>
  );
}

/** Calls the feature's count hook in its own component so hooks stay in a stable order. */
function CountBadge({ useCount }: { useCount: () => number }) {
  const n = useCount();
  return n > 0 ? (
    <span className="nav-count rounded-full bg-[#d03b3b] px-1.5 text-[10px] font-semibold text-white tabular-nums">
      {n}
    </span>
  ) : null;
}

/** Appium engine state, with a restart button. Sits at the bottom of the sidebar. */
function EngineStatus() {
  const [status, setStatus] = useState<WorkerStatus>({ state: "starting" });

  useEffect(() => {
    api.workerStatus().then(setStatus);
    const unlisten = api.onWorkerStatus(setStatus);
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  return (
    <div className="nav-footer flex items-center gap-2 rounded-md px-2 py-1 text-xs">
      <span
        className={cn(
          "size-2 shrink-0 rounded-full",
          status.state === "ready" && "bg-green-500",
          status.state === "starting" && "animate-pulse bg-amber-500",
          status.state === "failed" && "bg-red-500",
        )}
      />
      <span
        className="nav-label flex-1 truncate text-muted-foreground"
        title={status.state === "failed" ? status.error : undefined}
      >
        {status.state === "ready" && "Engine ready"}
        {status.state === "starting" && "Starting engine…"}
        {status.state === "failed" && "Engine failed"}
      </span>
      {status.state !== "starting" && (
        <Button variant="ghost" size="icon-xs" onClick={() => api.restartWorker()} title="Restart engine">
          <RotateCcw />
        </Button>
      )}
    </div>
  );
}
