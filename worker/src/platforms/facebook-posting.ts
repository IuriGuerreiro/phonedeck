// Posts a video as a reel. Facebook drops videos shared from outside the app, so this goes through
// "+" → Reel. The video sits alone in an album of its own: nothing else in the phone's gallery
// can be picked by mistake.
import { stat } from "node:fs/promises";
import type { Browser } from "../devices.ts";
import { checkScreen } from "../screen-check.ts";
import { byDesc, dismissSystemPrompts, findAny, labelRe, sleep, tap, tapAny } from "../ui.ts";
import { HOME_TAB, PLAYER, PROFILE_REELS, backToGrid, goToTabs, nodes, openProfile, same } from "./facebook.ts";
import { reelDetails, reelTiles } from "./facebook-parse.ts";
import { adbShell, confirmMs, pushVideo, sameCaption, type PostContent } from "./posting.ts";

const PKG = "com.facebook.katana";
const ALBUM = "Tapfleet";
const DIR = `/sdcard/Movies/${ALBUM}`;
export const remoteVideo = (postId: number) => `${DIR}/phonedeck-${postId}.mp4`;

const CREATE = [byDesc("(?i)^(create|criar|crear), .*")];
const REEL = [byDesc(labelRe("Reel"))];
const ALBUM_MENU = [byDesc("(?i)^(select album|selecionar álbum|seleccionar álbum), .*")];
const OUR_ALBUM = [byDesc(`(?i)^(select album|selecionar álbum|seleccionar álbum), ${ALBUM}$`)];
const ALBUM_ROW = /^(select album|selecionar álbum|seleccionar álbum), /i;
const GALLERY_ITEM = /^(create reel with|criar reel com|crear reel con) /i;
const IS_VIDEO = /^(create reel with|criar reel com|crear reel con) v[ií]deo\b/i;
const NEXT = [byDesc(labelRe("Next", "Seguinte", "Avançar", "Siguiente", "Next, go to sharing options", "Em seguida, acede às opções de partilha"))];
const CAPTION = ['android=new UiSelector().className("android.widget.AutoCompleteTextView")'];
const SHARE_NOW = [byDesc(labelRe("Share now", "Partilhar agora", "Compartilhar agora", "Compartir ahora"))];
const CONTINUE = [byDesc(labelRe("Continue", "Continuar"))];
const DONE = [byDesc(labelRe("Done", "Concluído", "Concluir", "Listo"))];
const WHO = "who can see this[?]|quem pode ver isto[?]|quem pode ver isso[?]|quién puede ver esto[?]";
const AUDIENCE = { private: ["Only me", "Apenas eu", "Só eu", "Somente eu", "Solo yo"], public: ["Public", "Público"] };

/** Facebook's editor follows the phone's rotation and hides half its buttons sideways. */
async function upright<T>(serial: string, fn: () => Promise<T>): Promise<T> {
  const auto = await adbShell(serial, "settings", "get", "system", "accelerometer_rotation");
  const was = await adbShell(serial, "settings", "get", "system", "user_rotation");
  await adbShell(serial, "settings", "put", "system", "accelerometer_rotation", "0");
  await adbShell(serial, "settings", "put", "system", "user_rotation", "0");
  try {
    return await fn();
  } finally {
    for (const [key, value] of [["user_rotation", was], ["accelerometer_rotation", auto]]) {
      if (/^\d$/.test(value)) await adbShell(serial, "settings", "put", "system", key, value).catch(() => {});
    }
  }
}

/** How many of the first reels had this caption before the post, so an old one can't pass for the new one. */
const already = new Map<number, number>();
/** Up to three pinned reels come before the newest one. */
const PINNED = 3;

export const prepareFacebookPost = (s: Browser, serial: string, username: string, content: PostContent) => upright(serial, async () => {
  already.set(content.postId, await countCaption(s, username, content.caption, PINNED));
  await copyVideo(s, serial, content);
  // A fresh start: a half-made reel or an open reel would be in the way, and the gallery has to be read again.
  await s.terminateApp(PKG);
  await (await goToTabs(s, HOME_TAB)).click();
  await tapAny(s, CREATE, "the Create button", 8000);
  await tapAny(s, REEL, "Reel in the Create menu", 5000);
  await pickVideo(s);
  await tapAny(s, NEXT, "Next in the reel editor", 60_000);
  await reachReview(s);
  await checkScreen(s, PKG);
  const field = await findAny(s, CAPTION, 3000);
  if (!field) throw new Error("Facebook's caption field was not found");
  await field.setValue(content.caption);
  await sleep(1000);
  if (await s.isKeyboardShown()) await s.hideKeyboard();
  await setAudience(s, content.visibility);
  await assertReview(s, content);
});

async function copyVideo(s: Browser, serial: string, content: PostContent) {
  const path = remoteVideo(content.postId);
  await adbShell(serial, "mkdir", "-p", DIR);
  // Leftovers of earlier posts. Only files this app put there.
  await adbShell(serial, "rm", "-f", `${DIR}/phonedeck-*.mp4`);
  await pushVideo(serial, content.filePath, path);
  await s.execute("mobile: broadcast", { action: "android.intent.action.MEDIA_SCANNER_SCAN_FILE", uri: `file://${path}` });
  await sleep(1500);
}

/** Open our album and its only video. */
async function pickVideo(s: Browser) {
  const menu = await findAny(s, ALBUM_MENU, 10_000);
  if (!menu) {
    await dismissSystemPrompts(s);
    throw new Error("Facebook can't open the gallery. On the phone, allow Facebook to use photos and videos (Settings → Apps → Facebook → Permissions), then try again.");
  }
  await menu.click();
  await sleep(1500);
  let found = false;
  let last = "";
  for (let i = 0; i < 60; i++) {
    const album = await findAny(s, OUR_ALBUM, 400);
    if (album) { await album.click(); found = true; break; }
    const rows = (await nodes(s)).filter((n) => ALBUM_ROW.test(n.desc));
    const seen = rows.map((r) => r.desc).join();
    if (rows.length < 2 || seen === last) break;
    last = seen;
    const x = Math.round((rows[0].box[0] + rows[0].box[2]) / 2);
    await s.action("pointer", { parameters: { pointerType: "touch" } })
      .move({ x, y: rows[rows.length - 1].box[3] - 40 }).down().pause(50)
      .move({ x, y: rows[0].box[1] + 40, duration: 400 }).pause(100).up().perform();
    await sleep(700);
  }
  if (!found) throw new Error(`Facebook's gallery doesn't show the ${ALBUM} album yet. Try again.`);
  await sleep(2500);
  if (!(await findAny(s, OUR_ALBUM, 5000))) throw new Error(`Facebook did not open the ${ALBUM} album`);
  const items = (await nodes(s)).filter((n) => GALLERY_ITEM.test(n.desc));
  if (items.length !== 1 || !IS_VIDEO.test(items[0].desc)) throw new Error(`Expected only this post's video in the ${ALBUM} album, found ${items.length} items`);
  const [x1, y1, x2, y2] = items[0].box;
  await tap(s, (x1 + x2) / 2, (y1 + y2) / 2);
}

/** Get to the final screen, past the question an account gets once before its first reel. */
async function reachReview(s: Browser) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await findAny(s, SHARE_NOW, 1500)) return;
    // Default audience: leave what Facebook has selected. Every post sets its own below.
    const next = await findAny(s, [...CONTINUE, ...DONE], 500);
    if (next) { await next.click(); await sleep(2500); }
  }
  throw new Error("Facebook did not open the final screen for the reel");
}

const audienceRow = (visibility: PostContent["visibility"]) => [byDesc(`(?i)^(${WHO}), (${AUDIENCE[visibility].join("|")})$`)];

async function setAudience(s: Browser, visibility: PostContent["visibility"]) {
  if (await findAny(s, audienceRow(visibility), 1500)) return;
  await tapAny(s, [byDesc(`(?i)^(${WHO}),.*`)], "the audience setting");
  const names = AUDIENCE[visibility].join("|");
  await tapAny(s, [`android=new UiSelector().className("android.widget.RadioButton").descriptionMatches("(?i)^(${names})(,.*)?$")`], "the audience option", 5000);
  await sleep(500);
  await tapAny(s, DONE, "Done in the audience list");
  await sleep(1500);
}

async function assertReview(s: Browser, content: PostContent) {
  const field = await findAny(s, CAPTION, 3000);
  if (!field || (await field.getText()).trim() !== content.caption.trim()) throw new Error("The caption on the phone differs from this draft. Prepare it again.");
  if (!(await findAny(s, audienceRow(content.visibility), 3000))) throw new Error("The audience on the phone differs from this draft. Prepare it again.");
}

export const publishFacebookPost = (s: Browser, serial: string, username: string, content: PostContent, onPress: () => void, note: (text: string) => void) => upright(serial, async () => {
  await checkScreen(s, PKG);
  await assertReview(s, content);
  const button = await findAny(s, SHARE_NOW, 4000);
  if (!button) throw new Error("Could not find Share now on screen");
  onPress();
  await button.click();
  await sleep(4000);
  if (await findAny(s, SHARE_NOW, 1500)) throw new Error("Facebook is still showing the share screen. Check the phone before trying again.");
  note("Uploading to Facebook…");
  const before = already.get(content.postId) ?? 0;
  const deadline = Date.now() + confirmMs((await stat(content.filePath)).size);
  while (Date.now() < deadline) {
    await sleep(8000);
    await dismissSystemPrompts(s);
    await checkScreen(s, PKG);
    // The new reel pushes the others one place down, so look one further than before.
    const now = await countCaption(s, username, content.caption, PINNED + 1).catch((err) => {
      if (err?.code === "needs_attention") throw err;
      return 0;
    });
    if (now > before) { already.delete(content.postId); return; }
  }
  throw new Error("Share was pressed, but the reel hasn't shown up on the profile yet. Check Facebook before posting again.");
});

/** How many of the profile's first `limit` reels have `caption`. Private reels have no link, so captions are all there is. */
export async function countCaption(s: Browser, username: string, caption: string, limit: number): Promise<number> {
  if (!same(await openProfile(s), username)) throw new Error("Facebook profile does not match the requested account");
  const tab = await findAny(s, PROFILE_REELS, 3000);
  if (!tab) return 0;
  await tab.click();
  await sleep(3000);
  const { height } = await s.getWindowSize();
  let matches = 0;
  const count = Math.min(limit, reelTiles(await nodes(s)).length);
  for (let i = 0; i < count; i++) {
    const tile = reelTiles(await nodes(s))[i];
    if (!tile || tile.box[1] > height * 0.8) break;
    await tap(s, (tile.box[0] + tile.box[2]) / 2, (tile.box[1] + Math.min(tile.box[3], height * 0.85)) / 2);
    if (!(await findAny(s, PLAYER, 8000))) break;
    await sleep(1000);
    if (sameCaption(reelDetails(await nodes(s), tile.views)?.caption ?? "", caption)) matches++;
    if (!(await backToGrid(s))) break;
  }
  return matches;
}
