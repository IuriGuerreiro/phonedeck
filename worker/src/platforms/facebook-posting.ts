// Posts a video as a reel. Facebook drops videos shared from outside the app, so this goes through
// "+" → Reel. The video sits alone in an album of its own: nothing else in the phone's gallery
// can be picked by mistake.
import { stat } from "node:fs/promises";
import type { Browser } from "../devices.ts";
import { checkScreen } from "../screen-check.ts";
import { byDesc, byText, dismissSystemPrompts, findAny, labelRe, sleep, tap, tapAny } from "../ui.ts";
import { HOME_TAB, backToGrid, goToTabs, gridViews, nextReel, nodes, openFirstReel, openProfile, openReelDetails, openReelsGrid, same } from "./facebook.ts";
import { NeedsAttention, type PostContent } from "./types.ts";
import { PINNED, hasNewReel } from "./facebook-parse.ts";
import { adbShell, confirmMs, pushVideo, sameCaption } from "./posting.ts";

const PKG = "com.facebook.katana";
const ALBUM = "Tapfleet";
const DIR = `/sdcard/Movies/${ALBUM}`;
export const remoteVideo = (postId: number) => `${DIR}/tapfleet-${postId}.mp4`;

const CREATE = [byDesc("(?i)^(create|criar|crear), .*")];
const REEL = [byDesc(labelRe("Reel"))];
const ALBUM_MENU = [byDesc("(?i)^(select album|selecionar álbum|seleccionar álbum), .*")];
const OUR_ALBUM = [byDesc(`(?i)^(select album|selecionar álbum|seleccionar álbum), ${ALBUM}$`)];
const ALBUM_ROW = /^(select album|selecionar álbum|seleccionar álbum), /i;
const GALLERY_ITEM = /^(create reel with|criar reel com|crear reel con) /i;
const IS_VIDEO = /^(create reel with|criar reel com|crear reel con) v[ií]deo\b/i;
// "Continue editing your last reel?", after one that was prepared but not shared.
const SAVE_DRAFT = [byText(labelRe("Save as draft", "Save to drafts", "Save draft", "Guardar nos rascunhos", "Salvar rascunho", "Salvar nos rascunhos", "Guardar en borradores", "Guardar borrador"))];
const NEXT = [byDesc(labelRe("Next", "Seguinte", "Avançar", "Siguiente", "Next, go to sharing options", "Em seguida, acede às opções de partilha"))];
const CAPTION = ['android=new UiSelector().className("android.widget.AutoCompleteTextView")'];
const SHARE_NOW = [byDesc(labelRe("Share now", "Partilhar agora", "Compartilhar agora", "Compartir ahora"))];
const CONTINUE = [byDesc(labelRe("Continue", "Continuar"))];
// The question an account gets once: its title, and then the choices.
const AUDIENCE_QUESTION = [byDesc(labelRe("Review audience", "Rever público", "Revisar público", "Revisar audiencia"))];
const DONE = [byDesc(labelRe("Done", "Concluído", "Concluir", "Listo"))];
const WHO = "who can see this[?]|quem pode ver isto[?]|quem pode ver isso[?]|quién puede ver esto[?]";
const AUDIENCE = { private: ["Only me", "Apenas eu", "Só eu", "Somente eu", "Solo yo"], public: ["Public", "Público"] };

/** The profile's captions before the post, and the screen the post was left on. By phone. */
const prepared = new Map<string, { postId: number; before: string[]; screen: string }>();
/** More reels in a row with the same caption than this can't be told apart in reasonable time. */
const MAX_READ = 12;

/**
 * Identifies the open share screen: the running app and this one instance of the screen. Facebook doesn't show the
 * account or the file there, but choosing another video or switching profile opens a new screen.
 */
async function screenId(serial: string): Promise<string> {
  const pid = await adbShell(serial, "pidof", PKG).catch(() => "");
  const top = await adbShell(serial, "dumpsys activity activities | grep -E '(top|m)ResumedActivity'");
  const record = top.match(/ActivityRecord\{(\S+) \S+ com\.facebook\.katana\/\S+ (t\d+)/);
  if (!pid || !record) throw new Error("Could not identify Facebook's share screen");
  return `${pid} ${record[1]} ${record[2]}`;
}

export const prepareFacebookPost = async (s: Browser, serial: string, content: PostContent, username: string): Promise<{ ready: true }> => {
  prepared.delete(serial);
  await copyVideo(s, serial, content);
  // A fresh start: a half-made reel or an open reel would be in the way, and the gallery has to be read again.
  await s.terminateApp(PKG);
  // Also checks the account, after the restart.
  const before = await captionsBefore(s, username, content.caption);
  const wait = Math.min(5 * 60_000, confirmMs((await stat(content.filePath)).size) - 3 * 60_000);
  if (!(await openReview(s, wait))) {
    // Facebook can hang on "Processing" for good, and going back doesn't end it. Nothing has been shared yet.
    await s.terminateApp(PKG);
    if (!(await openReview(s, wait))) throw new Error("Facebook did not open the final screen for the reel");
  }
  await checkScreen(s, PKG);
  const field = await findAny(s, CAPTION, 3000);
  if (!field) throw new Error("Facebook's caption field was not found");
  await field.setValue(content.caption);
  await sleep(1000);
  if (await s.isKeyboardShown()) await s.hideKeyboard();
  await setAudience(s, content.visibility);
  await assertReview(s, content);
  prepared.set(serial, { postId: content.postId, before, screen: await screenId(serial) });
  return { ready: true };
};

/** From the home feed to the final screen with the video in it. False when Facebook got stuck on the way. */
async function openReview(s: Browser, wait: number): Promise<boolean> {
  await (await goToTabs(s, HOME_TAB)).click();
  if (!(await findAny(s, CREATE, 5000))) {
    // Facebook hides its top bar after scrolling, here through the reels. Pulling down a little shows it again.
    const { width, height } = await s.getWindowSize();
    await s.action("pointer", { parameters: { pointerType: "touch" } })
      .move({ x: Math.round(width / 2), y: Math.round(height * 0.45) }).down().pause(50)
      .move({ x: Math.round(width / 2), y: Math.round(height * 0.6), duration: 400 }).pause(200).up().perform();
    await sleep(1000);
  }
  await tapAny(s, CREATE, "the Create button", 8000);
  await tapAny(s, REEL, "Reel in the Create menu", 5000);
  await pickVideo(s);
  if (!(await findAny(s, NEXT, 60_000))) throw new Error("Facebook did not open the reel editor");
  // Let the video load first.
  await sleep(4000);
  await tapAny(s, NEXT, "Next in the reel editor");
  return reachReview(s, wait);
}

async function copyVideo(s: Browser, serial: string, content: PostContent) {
  const path = remoteVideo(content.postId);
  const scan = (file: string) => s.execute("mobile: broadcast", { action: "android.intent.action.MEDIA_SCANNER_SCAN_FILE", uri: `file://${file}` });
  await adbShell(serial, "mkdir", "-p", DIR);
  // Leftovers of earlier posts. Only names this app gives; anything else is somebody's own.
  const files = (await adbShell(serial, "ls", "-A", DIR)).split("\n").map((f) => f.trim()).filter(Boolean);
  const other = files.find((f) => !/^tapfleet-\d+\.mp4$/.test(f));
  if (other) throw new Error(`The phone's Movies/${ALBUM} folder has a file that isn't from Tapfleet (${other}). Move it to another folder, then try again.`);
  for (const file of files) {
    await adbShell(serial, "rm", "-f", `${DIR}/${file}`);
    await scan(`${DIR}/${file}`);
  }
  await pushVideo(s, serial, content.filePath, path);
  // Every photo and video the gallery has in an album with our name, in any folder.
  const deadline = Date.now() + 20_000;
  let album: string[] = [];
  while (Date.now() < deadline) {
    await sleep(1500);
    album = [...(await adbShell(serial, `content query --uri content://media/external/file --projection _data --where "bucket_display_name='${ALBUM}' AND media_type IN (1,3)"`)).matchAll(/_data=(.+)/g)].map((m) => m[1].trim());
    if (album.length === 1 && album[0].endsWith(path.replace("/sdcard", ""))) return;
  }
  throw new Error(album.length ? `The phone's gallery has other files in an album called ${ALBUM}. Rename that album, then try again.` : "The phone's gallery did not pick up the video. Try again.");
}

/** Open our album and its only video. */
async function pickVideo(s: Browser) {
  let menu = await findAny(s, [...ALBUM_MENU, ...SAVE_DRAFT], 10_000);
  const draft = await findAny(s, SAVE_DRAFT, 500);
  if (draft) {
    // Never discard it: it may be a reel a person was making.
    await draft.click();
    menu = await findAny(s, ALBUM_MENU, 10_000);
  }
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
    const { height } = await s.getWindowSize();
    const x = Math.round((rows[0].box[0] + rows[0].box[2]) / 2);
    await s.action("pointer", { parameters: { pointerType: "touch" } })
      .move({ x, y: Math.round(Math.min(rows[rows.length - 1].box[3] - 40, height * 0.85)) }).down().pause(50)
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

const audienceOption = (visibility: PostContent["visibility"]) =>
  `android=new UiSelector().className("android.widget.RadioButton").descriptionMatches("(?i)^(${AUDIENCE[visibility].join("|")})(,.*)?$")`;

/** Get to the final screen, past the question an account gets once before its first reel. */
async function reachReview(s: Browser, wait: number): Promise<boolean> {
  const deadline = Date.now() + wait;
  while (Date.now() < deadline) {
    if (await findAny(s, SHARE_NOW, 1500)) return true;
    await checkScreen(s, PKG);
    // Default audience: leave what Facebook has selected. Every post sets its own below.
    const next = await findAny(s, [...CONTINUE, ...DONE], 500);
    if (!next) continue;
    // Warnings have a "Continue" too. Only this question may be answered.
    if (!(await findAny(s, [...AUDIENCE_QUESTION, audienceOption("private")], 1500))) {
      throw new NeedsAttention("Facebook is asking something before the reel can be shared");
    }
    await next.click();
    await sleep(2500);
  }
  return false;
}

const audienceRow = (visibility: PostContent["visibility"]) => [byDesc(`(?i)^(${WHO}), (${AUDIENCE[visibility].join("|")})$`)];

async function setAudience(s: Browser, visibility: PostContent["visibility"]) {
  if (await findAny(s, audienceRow(visibility), 1500)) return;
  await tapAny(s, [byDesc(`(?i)^(${WHO}),.*`)], "the audience setting");
  await tapAny(s, [audienceOption(visibility)], "the audience option", 5000);
  await sleep(500);
  await tapAny(s, DONE, "Done in the audience list");
  await sleep(1500);
}

async function assertReview(s: Browser, content: PostContent) {
  const field = await findAny(s, CAPTION, 3000);
  if (!field || (await field.getText()).trim() !== content.caption.trim()) throw new Error("The caption on the phone differs from this draft. Prepare it again.");
  if (!(await findAny(s, audienceRow(content.visibility), 3000))) throw new Error("The audience on the phone differs from this draft. Prepare it again.");
}

export const publishFacebookPost = async (s: Browser, username: string, content: PostContent, onPress: () => void, note: (text: string) => void, serial: string): Promise<{ posted: true }> => {
  await checkScreen(s, PKG);
  const ready = prepared.get(serial);
  prepared.delete(serial);
  if (ready?.postId !== content.postId || ready.screen !== await screenId(serial)) {
    throw new Error("The reel on the phone was changed or reopened since it was prepared. Prepare it again.");
  }
  await assertReview(s, content);
  const button = await findAny(s, SHARE_NOW, 4000);
  if (!button) throw new Error("Could not find Share now on screen");
  onPress();
  await button.click();
  await sleep(4000);
  if (await findAny(s, SHARE_NOW, 1500)) throw new Error("Facebook is still showing the share screen. Check the phone before trying again.");
  note("Uploading to Facebook…");
  const deadline = Date.now() + confirmMs((await stat(content.filePath)).size);
  let seen = 0;
  while (Date.now() < deadline) {
    await sleep(seen ? 1000 : 8000);
    await dismissSystemPrompts(s);
    await checkScreen(s, PKG);
    // Never restarts Facebook: that could stop the upload.
    const after = await readCaptions(s, username, ready.before.length + 1, false).catch((err) => {
      if (err?.code === "needs_attention") throw err;
      return null;
    });
    // Twice in a row: a swipe that didn't register reads one reel twice, which can look like a new one.
    seen = after && hasNewReel(ready.before, after, content.caption) ? seen + 1 : 0;
    if (seen === 2) return { posted: true };
  }
  throw new Error("Share was pressed, but the reel hasn't shown up on the profile yet. Check Facebook before posting again.");
};

/**
 * Captions of the profile's first `limit` reels, or all when there are fewer, in grid order.
 * Private reels have no link, so captions are all there is. Throws rather than return a partial list.
 * Swipes from the first reel to the next: opening them one by one sometimes shows another reel (seen on a real phone).
 */
export async function readCaptions(s: Browser, username: string, limit: number, restart = true): Promise<string[]> {
  if (!same(await openProfile(s, restart), username)) throw new Error("Facebook profile does not match the requested account");
  if (!(await openReelsGrid(s))) return [];
  // Swiping past the last reel just shows it again, so the end has to be known beforehand.
  const count = (await gridViews(s, limit)).length;
  await openFirstReel(s);
  const captions: string[] = [];
  for (let i = 0; i < count; i++) {
    if (i) await nextReel(s);
    captions.push((await openReelDetails(s, username, 0)).caption.replace(/\s+/g, " ").trim());
  }
  if (!(await backToGrid(s))) throw new Error("Facebook did not return to the reels grid");
  return captions;
}

/** The captions hasNewReel needs from before a post. */
async function captionsBefore(s: Browser, username: string, caption: string): Promise<string[]> {
  for (let limit = PINNED + 1; limit <= MAX_READ; limit += 4) {
    const captions = await readCaptions(s, username, limit);
    if (captions.length < limit || !sameCaption(captions[limit - 1], caption)) return captions;
  }
  throw new Error("This profile's newest reels all have this caption, so a new one can't be told apart. Change the caption.");
}
