// Explicit live test: publishes the supplied test item and deletes only its returned URL.
import { writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { startAppium } from "../src/appium.ts";
import { closeAll, setAppiumPort, withDevice } from "../src/devices.ts";
import { runJob } from "../src/actions.ts";
const [serial, filePath, mode = "prepare"] = process.argv.slice(2);
if (!serial || !filePath || !["prepare", "publish-delete"].includes(mode)) throw new Error("Usage: node test/wallapop-live.ts SERIAL PNG_PATH [prepare|publish-delete]");
const server = await startAppium(4732, "/tmp/tapfleet-wallapop-test");
setAppiumPort(server.port);
try {
  await withDevice(serial, async s => { process.stdout.write(JSON.stringify({foreground: await s.getCurrentPackage(), activity: await s.getCurrentActivity(), pickerInTree: (await s.getPageSource()).includes('com.google.android.photopicker')}) + "\n"); });
  const listingId = Date.now();
  assert.deepEqual(await runJob({action: "prepare_listing", serial, listingId, title: "Caderno TESTE Tapfleet - nao esta a venda", description: "Anuncio temporario para testar publicacao e eliminacao. Imagem ilustrativa. Nao esta a venda. Nao comprar. Sera eliminado imediatamente.", condition: "good", priceMinor: 500, filePath}), {ready:true});
  process.stdout.write("Listing prepared.\n");
  if (mode === "publish-delete") {
    const result = await runJob({action:"publish_listing", serial, listingId});
    if (typeof result !== "object" || result === null || !("remoteUrl" in result) || typeof result.remoteUrl !== "string") throw new Error("Publication returned no listing URL. Check phone for cleanup.");
    process.stdout.write(`Submitted ${result.remoteUrl}\n`);
    assert.deepEqual(await runJob({action:"delete_listing",serial,remoteUrl:result.remoteUrl}), {deleted:true});
    process.stdout.write("Listing deleted.\n");
  }
} catch (error) {
  await withDevice(serial, async s => { await writeFile("/tmp/tapfleet-wallapop-failure.xml", await s.getPageSource()); }).catch(() => {});
  throw error;
} finally { await closeAll(); server.stop(); }
