import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { stat } from "node:fs/promises";
import type { Browser } from "../devices.ts";
import { byDesc, byText, labelRe, findAny, tapAny, dismissSystemPrompts, sleep, swipeUp } from "../ui.ts";

const run = promisify(execFile);
const PKG = "com.wallapop";
export type ListingContent = {
  listingId: number; title: string; description: string; priceMinor: number;
  condition: "new" | "like_new" | "good" | "fair" | "for_parts";
  filePath: string;
};
const labels = (...values: string[]) => [byDesc(labelRe(...values)), byText(labelRe(...values))];
const tag = (value: string) => [byDesc(labelRe(value)), `android=new UiSelector().resourceId("${value}")`];
const field = (value: string) => [`//*[@content-desc="${value}"]//android.widget.EditText`, `//*[@resource-id="${value}"]//android.widget.EditText`];
const next = (s: Browser) => tapAny(s, labels("Continuar", "Continue"), "Continue", 20000);
async function keyboardOff(s: Browser) { if (await s.isKeyboardShown()) { await s.back(); await sleep(500); } }
async function set(s: Browser, selectors: string[], value: string) {
  const el = await findAny(s, selectors, 15000);
  if (!el) throw new Error("Listing field not found. Check the phone.");
  await el.setValue(value);
  await keyboardOff(s);
}
async function findBelow(s: Browser, selectors: string[]) {
  for (let i = 0; i < 5; i++) {
    const el = await findAny(s, selectors, 600);
    if (el) return el;
    await swipeUp(s);
  }
  throw new Error("Listing field not found after scrolling. Check the phone.");
}

export async function prepareWallapop(s: Browser, serial: string, content: ListingContent, onPhotoReady: () => void) {
  if (content.title.length > 50 || content.description.length > 640) throw new Error("Wallapop allows 50 title and 640 description characters");
  const album = `Tapfleet-${content.listingId}`;
  const remote = `/sdcard/Pictures/${album}/tapfleet-sale-${content.listingId}.png`;
  await run("adb", ["-s", serial, "shell", "mkdir", "-p", `/sdcard/Pictures/${album}`]);
  await run("adb", ["-s", serial, "push", content.filePath, remote], { timeout: 60000 });
  await run("adb", ["-s", serial, "shell", "touch", remote]);
  const localSize = (await stat(content.filePath)).size;
  const copied = await run("adb", ["-s", serial, "shell", "stat", "-c", "%s", remote]);
  if (Number(copied.stdout.trim()) !== localSize) throw new Error("Photo copy is incomplete");
  await s.execute("mobile: broadcast", { action: "android.intent.action.MEDIA_SCANNER_SCAN_FILE", uri: `file://${remote}` });
  for (let i = 0; i < 4 && (await s.getCurrentPackage()) === "com.google.android.photopicker"; i++) {
    await s.back(); await sleep(400);
  }
  await s.terminateApp(PKG).catch(() => {});
  await s.activateApp(PKG);
  await tapAny(s, labels("icon, Vender", "Vender", "Sell", "Adicionar produto"), "Sell tab", 20000);
  await set(s, tag("itemUploadSummaryTextField"), content.title);
  await next(s);
  await tapAny(s, tag("photo_picker_add_image_icon0"), "Add photo", 20000);
  await tapAny(s, labels("Selecionar fotos da galeria", "Select photos from gallery"), "Gallery");
  // Android's picker sorts recent images first. Verify the newest MediaStore row
  // belongs to our upload before selecting it, and check again before continuing.
  const assertNewest = async () => {
    const { stdout } = await run("adb", ["-s", serial, "shell", "content", "query", "--uri", "content://media/external/images/media", "--projection", "_data", "--sort", "'date_modified DESC,_id DESC'"], {maxBuffer: 16 << 20});
    const first = stdout.split("\n")[0];
    if (first !== `Row: 0 _data=${remote.replace("/sdcard/", "/storage/emulated/0/")}`) throw new Error("The newest gallery photo is not this listing's upload. Prepare again.");
  };
  const photosTab = await findAny(s, labels("Fotos", "Photos"), 2000);
  if (photosTab) await photosTab.click();
  const photoSelector = byDesc("(?i)^(Photo taken|Photo created|Foto criado|Foto tirada).*" );
  if (!(await findAny(s, [photoSelector], 15000))) throw new Error("Gallery photos did not load");
  await assertNewest();
  const photos = await s.$$(photoSelector).getElements();
  if (!photos[0]) throw new Error("Uploaded photo not found");
  await photos[0].click();
  await assertNewest();
  const done = await findAny(s, labels("Concluir", "Done"), 2000);
  if (done) await done.click();
  await next(s);
  onPhotoReady();
  if (await findAny(s, labels("Seleciona uma categoria", "Select a category"), 1000)) throw new Error("Choose the category on the phone, then click Finish preparation in Selling.");
  return finishWallapopPreparation(s, content);
}

export async function finishWallapopPreparation(s: Browser, content: ListingContent) {
  await set(s, field("itemUploadTitleTextArea"), content.title);
  await set(s, field("itemUploadDescriptionTextArea"), content.description);
  const conditions = { new: ["Novo", "New"], like_new: ["Praticamente novo", "As good as new"], good: ["Bom estado", "Good condition"], fair: ["Em estado razoável", "Fair condition"], for_parts: ["Com bastante uso.", "Has given it all"] };
  let selected = false;
  for (let i = 0; i < 2 && !selected; i++) {
    const dropdown = await findBelow(s, tag("itemUploadConditionDropdown"));
    await s.execute("mobile: clickGesture", {elementId: dropdown.elementId});
    const option = await findAny(s, labels(...conditions[content.condition]), 3000);
    if (option) { await option.click(); selected = true; }
  }
  if (!selected) throw new Error("Condition choices did not open. Check the phone, then finish preparation.");
  const price = await findBelow(s, tag("itemUploadPriceTextField"));
  await price.setValue((content.priceMinor / 100).toFixed(2).replace(".", ","));
  await keyboardOff(s);
  // Leave category visible for review. Wallapop suggests it from the item and photo.
  return { ready: true };
}

export function displayedPriceMinor(text: string): number {
  const amount = text.replace(/[^0-9,.]/g, "");
  const decimal = amount.match(/[,.](\d{1,2})$/);
  if (decimal) {
    const whole = amount.slice(0, decimal.index).replace(/[^0-9]/g, "");
    return Number(whole) * 100 + Number(decimal[1].padEnd(2, "0"));
  }
  return Number(amount.replace(/[^0-9]/g, "")) * 100;
}

export function wallapopUrl(value: string): string {
  const url = new URL(value.trim());
  if (url.protocol !== "https:" || !(url.hostname === "wallapop.com" || url.hostname.endsWith(".wallapop.com")) || !/^\/item\/[^/]+/.test(url.pathname)) throw new Error("Expected a Wallapop item link");
  return url.href;
}

async function shareUrl(s: Browser): Promise<string> {
  const other = labels("Outro", "Other");
  const copy = labels("Copiar", "Copiar link", "Copy", "Copy link");
  const browser = labels("Brave", "Chrome");
  // Some versions show Wallapop's own sheet; Xiaomi may open the Android chooser directly.
  if (!(await findAny(s, [...other, ...copy, ...browser], 1500))) {
    const { width, height } = await s.getWindowSize();
    await s.execute("mobile: clickGesture", { x: Math.round(width * .81), y: Math.round(height * .075) });
  }
  const more = await findAny(s, other, 1500);
  if (more) await more.click();
  const copyLink = await findAny(s, copy, 2000);
  if (copyLink) {
    await copyLink.click();
    const clipboard = Buffer.from(await s.getClipboard(), "base64").toString("utf8");
    const link = clipboard.match(/https:\/\/[^\s]+/)?.[0];
    if (!link) throw new Error("The copied share text contains no listing link");
    return wallapopUrl(link);
  }
  // Opening the shared link in a browser reveals its address without sending a message.
  await tapAny(s, browser, "Brave or Chrome in the share chooser", 5000);
  const address = await findAny(s, ["id=com.brave.browser:id/url_bar", "id=com.android.chrome:id/url_bar"], 15000);
  if (!address) throw new Error("Listing submitted, but its link could not be read from the browser. Check Wallapop before retrying.");
  await address.click();
  const text = await address.getText();
  const remoteUrl = wallapopUrl(text.startsWith("https://") ? text : `https://${text}`);
  await s.activateApp(PKG);
  return remoteUrl;
}

export async function publishWallapop(s: Browser, content: ListingContent, onPress: () => void) {
  if ((await s.getCurrentPackage()) !== PKG) throw new Error("Return to the prepared listing on Wallapop");
  const {width, height} = await s.getWindowSize();
  for (let i = 0; i < 2; i++) await s.execute("mobile: scrollGesture", {left: 10, top: Math.round(height * .25), width: width - 20, height: Math.round(height * .5), direction: "up", percent: 1});
  const title = await findAny(s, field("itemUploadTitleTextArea"), 3000);
  const description = await findAny(s, field("itemUploadDescriptionTextArea"), 3000);
  if (!title || !description || (await title.getText()) !== content.title || (await description.getText()) !== content.description) throw new Error("The phone's listing differs from this draft. Prepare it again.");
  const price = await findBelow(s, tag("itemUploadPriceTextField"));
  if (displayedPriceMinor(await price.getText()) !== content.priceMinor) throw new Error("The price on the phone differs from this draft. Prepare it again.");
  await next(s);
  const shipping = await findAny(s, labels("Ativar envio", "Activate shipping"), 10000);
  if (!shipping) throw new Error("Shipping review not found. Prepare the listing again.");
  if ((await shipping.getAttribute("checked")) === "true") await shipping.click();
  const publish = await findAny(s, labels("Adicionar produto", "Upload product"), 4000);
  if (!publish) throw new Error("Final publish button not found");
  onPress();
  await publish.click();
  await dismissSystemPrompts(s);
  const confirmed = await findAny(s, labels("Entendido", "Got it"), 30000);
  if (!confirmed) throw new Error("Publication was submitted but could not be confirmed. Check Wallapop; a missing location may need attention.");
  await confirmed.click();
  const remoteUrl = await shareUrl(s);
  return { submitted: true, remoteUrl };
}

export async function deleteWallapop(s: Browser, url: string) {
  const remoteUrl = wallapopUrl(url);
  await s.execute("mobile: deepLink", { url: remoteUrl, package: PKG });
  if (!(await findAny(s, labels("Reservar", "Reserve"), 15000)) || !(await findAny(s, labels("Vendido", "Sold"), 3000))) throw new Error("This is not an owned listing. Deletion stopped.");
  const { width, height } = await s.getWindowSize();
  await s.execute("mobile: clickGesture", { x: Math.round(width * .93), y: Math.round(height * .075) });
  await tapAny(s, labels("Eliminar produto", "Delete product"), "Delete product");
  await tapAny(s, labels("Sim, eliminar", "Yes, delete"), "Confirm deletion");
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await findAny(s, labels("Tu", "You", "icon, Tu", "icon, You"), 300)) return { deleted: true };
    await sleep(500);
  }
  throw new Error("Deletion has not been confirmed. Check Wallapop.");
}
