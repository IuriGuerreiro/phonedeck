// Prepares a real Reel on Instagram and stops before Share, unless --publish is given.
//   node test/instagram-posting-live.ts SERIAL USERNAME MP4_PATH [--publish]
import assert from "node:assert/strict";
import { startAppium } from "../src/appium.ts";
import { closeAll, setAppiumPort } from "../src/devices.ts";
import { runJob } from "../src/actions.ts";

const [serial, username, filePath, flag] = process.argv.slice(2);
if (!serial || !username || !filePath) throw new Error("Usage: node test/instagram-posting-live.ts SERIAL USERNAME MP4_PATH [--publish]");
const server = await startAppium(4731, "/tmp/sma-posting-test");
setAppiumPort(server.port);
const post = { serial, platform: "instagram", username, postId: Date.now(), filePath, caption: "Tapfleet upload test #tapfleet", visibility: "public" as const };
try {
  assert.deepEqual(await runJob({ action: "prepare_post", ...post }), { ready: true });
  process.stdout.write("Reel prepared with its caption, Facebook and Story sharing off.\n");
  if (flag === "--publish") {
    assert.deepEqual(await runJob({ action: "publish_post", serial, platform: "instagram", username, postId: post.postId }), { posted: true });
    process.stdout.write("Published and found on the profile.\n");
  } else process.stdout.write("Share was not pressed.\n");
} finally { await closeAll(); server.stop(); }
