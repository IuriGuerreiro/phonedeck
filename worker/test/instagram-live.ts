// Runs the Instagram jobs on a real phone: accounts, switching, profile and reel counts, a short warm-up.
// Likes and follows are off, so nothing visible happens on the account.
//   node test/instagram-live.ts SERIAL [KEYWORD]
import assert from "node:assert/strict";
import { startAppium } from "../src/appium.ts";
import { closeAll, setAppiumPort } from "../src/devices.ts";
import { runJob } from "../src/actions.ts";

const [serial, keyword = "receitas"] = process.argv.slice(2);
if (!serial) throw new Error("Usage: node test/instagram-live.ts SERIAL [KEYWORD]");
const server = await startAppium(4731, "/tmp/sma-instagram-test");
setAppiumPort(server.port);
const step = async (name: string, job: Parameters<typeof runJob>[0]) => {
  const started = Date.now();
  const result = await runJob(job);
  process.stdout.write(`${name} (${Math.round((Date.now() - started) / 1000)}s): ${JSON.stringify(result)}\n`);
  return result as Record<string, unknown>;
};
try {
  const { accounts } = await step("list_accounts", { action: "list_accounts", serial, platform: "instagram" }) as { accounts: string[] };
  assert.ok(accounts.length > 0, "no Instagram accounts found");
  const username = accounts[0];
  await step("switch_account", { action: "switch_account", serial, platform: "instagram", username });
  const stats = await step("account_analytics", { action: "account_analytics", serial, platform: "instagram", username });
  assert.equal(String(stats.username).toLowerCase(), username.toLowerCase());
  assert.ok(Number.isInteger(stats.followers) && Number.isInteger(stats.posts) && stats.likes === null);
  const { videos } = await step("video_analytics", { action: "video_analytics", serial, platform: "instagram", username }) as { videos: { url: string }[] };
  assert.ok(videos.length <= Number(stats.posts));
  for (const v of videos) assert.match(v.url, /^https:\/\/www\.instagram\.com\/(reel|p)\/[\w-]+\/$/);
  const warm = (keywords: string[]) => step(`warmup ${keywords[0] ?? "Reels"}`, {
    action: "warmup", serial, platform: "instagram", username, minutes: 1, watchMinSec: 3, watchMaxSec: 6,
    likeChance: 0, followChance: 0, keywords,
  });
  assert.ok(Number((await warm([])).videos) >= 3);
  assert.ok(Number((await warm([keyword])).videos) >= 3);
} finally { await closeAll(); server.stop(); }
