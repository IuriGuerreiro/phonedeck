// PC tools (Node, JDK, adb, Appium) and the per-phone setup guide.
import { Button } from "@/components/ui/button";

import { PcSetup } from "@/setup/PcSetup";
import { PhoneSetup } from "@/setup/PhoneSetup";

import { useHash } from "@/lib/preferences";
import { GettingStarted } from "./GettingStarted";
import { useFleet } from "@/data/Fleet";

export default function SetupPage() {
  const hash = useHash();
  const { setup: status, setupError, refreshSetup: refresh, missingTools } = useFleet();
  const pcReady = !!status && !missingTools;
  const tab = hash === "#setup/phones" || (hash === "#setup" && pcReady) ? "phones" : "pc";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-4">
        <h1 className="text-lg font-semibold">Setup</h1>
        <nav className="flex gap-1">
          {(["pc", "phones"] as const).map((t) => (
            <Button
              key={t}
              size="sm"
              variant={tab === t ? "secondary" : "ghost"}
              onClick={() => (location.hash = "setup/" + t)}
            >
              {t === "pc" ? "This PC" : "Phones"}
            </Button>
          ))}
        </nav>
      </div>
      {setupError && (
        <div role="alert" className="text-sm text-destructive">
          Couldn’t check this PC. {setupError}{" "}
          <Button size="sm" variant="outline" onClick={() => void refresh()}>
            Retry
          </Button>
        </div>
      )}
      {status && <GettingStarted />}
      {tab === "pc" ? (
        (!setupError || status) && <PcSetup status={status} refresh={refresh} />
      ) : (
        <PhoneSetup udev={status?.udev} refreshStatus={refresh} />
      )}
    </div>
  );
}
