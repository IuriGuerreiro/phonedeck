// Opt-in check on a real phone logged in to Facebook. Publishes nothing. --warmup watches reels
// for a minute and may like one. --creator reads three reels of the first creator in the feed.
import assert from "node:assert/strict";
import { startAppium } from "../src/appium.ts";
import { closeAll, setAppiumPort, withDevice } from "../src/devices.ts";
import { runJob } from "../src/actions.ts";
import { facebook, readProfileReels } from "../src/platforms/facebook.ts";
import { profileName } from "../src/platforms/facebook-parse.ts";
import { parseScreen } from "../src/screen-check.ts";
import { byText, sleep, tapAny } from "../src/ui.ts";

const [serial, ...flags] = process.argv.slice(2);
if (!serial) throw new Error("Usage: node test/facebook-live.ts SERIAL [--warmup [KEYWORD]] [--creator]");
const server = await startAppium(4731, "/tmp/tapfleet-facebook-test");
setAppiumPort(server.port);
const platform = "facebook";
const show = (name: string, value: unknown) => process.stdout.write(`${name}: ${JSON.stringify(value)}\n`);
try {
  const { accounts } = await runJob({ action: "list_accounts", serial, platform }) as { accounts: string[] };
  show("accounts", accounts);
  assert.ok(accounts.length);
  const username = accounts[0];
  show("switch", await runJob({ action: "switch_account", serial, platform, username }));
  show("stats", await runJob({ action: "account_analytics", serial, platform, username }));
  show("videos", await runJob({ action: "video_analytics", serial, platform, username }));
  if (flags.includes("--creator")) {
    const videos = await withDevice(serial, async (s) => {
      await facebook.openFeed(s);
      await tapAny(s, [byText("(?i).*(ver perfil|see profile|view profile)$")], "the creator", 8000);
      await sleep(6000);
      const name = profileName(parseScreen(await s.getPageSource()).filter((n) => n.pkg === facebook.package));
      assert.ok(name);
      return readProfileReels(s, name, 3);
    });
    show("creator", videos);
    assert.equal(videos.length, 3);
  }
  if (flags.includes("--warmup")) {
    const keyword = flags[flags.indexOf("--warmup") + 1];
    const keywords = keyword && !keyword.startsWith("--") ? [keyword] : [];
    show("warmup", await runJob({ action: "warmup", serial, platform, username, minutes: 1, watchMinSec: 4, watchMaxSec: 8, likeChance: 1, maxLikes: 1, followChance: 0, keywords }));
  }
} finally { await closeAll(); server.stop(); }
