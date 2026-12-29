// Prepares a reel on a real phone. Shares it only with --publish.
import { startAppium } from "../src/appium.ts";
import { closeAll, setAppiumPort } from "../src/devices.ts";
import { runJob } from "../src/actions.ts";
const [serial, username, filePath, flag] = process.argv.slice(2);
if (!serial || !username || !filePath) throw new Error("Usage: node test/facebook-posting-live.ts SERIAL PROFILE_NAME MP4_PATH [--publish]");
const server = await startAppium(4731, "/tmp/tapfleet-facebook-posting-test");
setAppiumPort(server.port);
const job = { serial, platform: "facebook", username, postId: Date.now() };
try {
  process.stdout.write(`${JSON.stringify(await runJob({ action: "prepare_post", ...job, filePath, caption: `Tapfleet upload test ${job.postId} #test`, visibility: "private" }))}\n`);
  if (flag === "--publish") process.stdout.write(`${JSON.stringify(await runJob({ action: "publish_post", ...job }))}\n`);
} finally { await closeAll(); server.stop(); }
