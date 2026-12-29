// Posting a Reel on Instagram through the app's own Create flow:
// Profile + → Create new reel → newest video in the gallery → Reel editor → Next → caption → Share.
// (Sharing the file to Instagram with an intent drops back to the feed on Instagram 457.)
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { promisify } from "node:util";
import type { Browser } from "../devices.ts";
import { checkScreen } from "../screen-check.ts";
import { byDesc, dismissSystemPrompts, findAny, labelRe, sleep, tap } from "../ui.ts";
// Only functions from instagram.ts: it imports this file too, so its constants may not be ready yet.
import { openProfile, parseInstagramCount, profileUsername } from "./instagram.ts";
import { confirmMs, pushVideo, remoteVideo, sameCaption } from "./posting.ts";
import type { PostContent } from "./types.ts";

const run = promisify(execFile);
const PKG = "com.instagram.android";
const id = (name: string) => `id=${PKG}:id/${name}`;

/** "+" on the profile opens a menu; "Create new reel" in it opens the gallery in Reel mode. */
const CREATE = [id("profile_header_create_button")];
const NEW_REEL = [byDesc(labelRe("Create new reel", "Criar novo reel", "Crear nuevo reel"))];
const GALLERY_TILE = id("gallery_grid_item_thumbnail");
const EDITOR_NEXT = [id("clips_right_action_button")];
const CAPTION = [id("caption_input_text_view")];
const SHARE = [id("share_button")];
const TOGGLE = id("toggle");
const POST_COUNT = [id("profile_header_familiar_post_count_value"), id("row_profile_header_textview_post_count")];
/** Notices on the way, each with one button that only acknowledges it (OK / Continue). */
const NOTICE_OK = [id("bb_primary_action_container"), id("clips_download_privacy_nux_button")];

/** Post count before each prepared post, to see the new one arrive. Keyed by post id. */
const countBefore = new Map<number, number>();

/** Tapfleet never grants permissions by itself: without video access, posting stops here. */
async function assertCanReadVideos(serial: string) {
  const { stdout } = await run("adb", ["-s", serial, "shell", "dumpsys", "package", PKG], { timeout: 10_000, maxBuffer: 16 << 20 });
  if (/android\.permission\.(READ_MEDIA_VIDEO|READ_EXTERNAL_STORAGE): granted=true/.test(stdout)) return;
  throw new Error("Instagram can't read videos on this phone. Allow it on the phone: Settings → Apps → Instagram → Permissions → Photos and videos.");
}

async function postCount(s: Browser): Promise<number> {
  const el = await findAny(s, POST_COUNT, 5000);
  if (!el) throw new Error("Instagram post count not found");
  return parseInstagramCount(await el.getText());
}

/** Open the newest gallery item, which must be a video: the one just copied to the phone. */
async function pickNewestVideo(s: Browser) {
  if (!(await findAny(s, [GALLERY_TILE], 10_000))) throw new Error("Instagram's gallery did not open");
  const first = (await s.$$(GALLERY_TILE).getElements())[0];
  const desc = ((await first.getAttribute("content-desc")) ?? "").toLowerCase();
  if (!/v[ií]deo/.test(desc)) throw new Error("The newest item in Instagram's gallery is not a video. Check the phone and prepare again.");
  // In Reel mode, tapping a video opens it in the editor.
  await first.click();
  await sleep(3000);
}

/** Go from the gallery to the caption screen, closing notices and permission prompts on the way. */
async function reachCaption(s: Browser) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await dismissSystemPrompts(s)) continue; // camera / microphone: always "Don't allow"
    await checkScreen(s, PKG);
    if (await findAny(s, CAPTION, 1000)) return;
    const notice = await findAny(s, NOTICE_OK, 500);
    if (notice) { await notice.click(); await sleep(1200); continue; }
    const next = await findAny(s, EDITOR_NEXT, 500);
    if (next) { await next.click(); await sleep(3000); continue; }
    await sleep(1000);
  }
  throw new Error("Instagram did not reach the caption screen");
}

/** Turn off every share-to toggle on the caption screen (Facebook, Story). */
async function crossPostingOff(s: Browser) {
  for (const t of await s.$$(TOGGLE).getElements()) {
    if ((await t.getAttribute("checked")) === "true") {
      await t.click();
      await sleep(600);
    }
  }
}

async function assertReview(s: Browser, content: Pick<PostContent, "caption">) {
  const field = await findAny(s, CAPTION, 3000);
  if (!field || (await field.getText()).trim() !== content.caption.trim()) throw new Error("The caption on the phone differs from this draft. Prepare it again.");
  for (const t of await s.$$(TOGGLE).getElements()) {
    if ((await t.getAttribute("checked")) === "true") throw new Error("Sharing to Facebook or the Story is on. Prepare this draft again.");
  }
  if (!(await findAny(s, SHARE, 3000))) throw new Error("Could not find Share on screen");
}

export async function prepareInstagramPost(s: Browser, serial: string, content: PostContent): Promise<{ ready: true }> {
  if (content.visibility !== "public") throw new Error("Instagram posts are visible to everyone");
  await assertCanReadVideos(serial);
  await openProfile(s);
  countBefore.set(content.postId, await postCount(s));
  await pushVideo(s, serial, content.filePath, remoteVideo(content.postId));
  await sleep(1500); // let the gallery pick up the new file
  await openProfile(s);
  await tapCreate(s);
  await pickNewestVideo(s);
  await reachCaption(s);
  const field = (await findAny(s, CAPTION, 3000))!;
  await field.click();
  await field.setValue(content.caption);
  await sleep(500);
  if (await s.isKeyboardShown()) await s.hideKeyboard();
  await sleep(800);
  await crossPostingOff(s);
  await assertReview(s, content);
  return { ready: true };
}

async function tapCreate(s: Browser) {
  const create = await findAny(s, CREATE, 4000);
  if (!create) throw new Error("Could not find Create (+) on the Instagram profile");
  await create.click();
  const reel = await findAny(s, NEW_REEL, 4000);
  if (!reel) throw new Error("Could not find Create new reel in Instagram's menu");
  await reel.click();
  await sleep(2500);
  // An earlier unfinished reel: "Start a new video" keeps it saved as a draft.
  const fresh = await findAny(s, [`android=new UiSelector().resourceId("${PKG}:id/auxiliary_button").textMatches("${labelRe("Start a new video", "Iniciar um novo vídeo", "Empezar un vídeo nuevo", "Iniciar un nuevo video")}")`], 1500);
  if (fresh) { await fresh.click(); await sleep(2000); }
  // Camera and microphone: always "Don't allow". The gallery works without them.
  while (await dismissSystemPrompts(s)) await sleep(500);
}

/** Presses Share once (calling `onPress` just before), then waits until the reel is on the profile. */
export async function publishInstagramPost(s: Browser, username: string, content: PostContent, onPress: () => void, note: (text: string) => void): Promise<{ posted: true }> {
  await checkScreen(s, PKG);
  await assertReview(s, content);
  const before = countBefore.get(content.postId);
  if (before === undefined) throw new Error("This draft is no longer prepared on the phone. Prepare it again.");
  const button = (await findAny(s, SHARE, 3000))!;
  onPress();
  await button.click();
  await sleep(3000);
  await answerShareSheets(s);
  if (await findAny(s, CAPTION, 1500)) throw new Error("Instagram is still showing the post screen. Check the phone before trying again.");
  note("Uploading to Instagram…");
  await confirmPosted(s, username, content, before);
  countBefore.delete(content.postId);
  return { posted: true };
}

/**
 * One-time sheets after Share on a new account. "About Reels" has a Share that finishes the
 * same post. "Also share your reels to Facebook?" gets Not now: Tapfleet never cross-posts.
 */
async function answerShareSheets(s: Browser) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && (await findAny(s, CAPTION, 1000))) {
    const share = await findAny(s, [id("clips_nux_sheet_share_button")], 500);
    if (share) { await share.click(); await sleep(2500); continue; }
    const notNow = await findAny(s, [`android=new UiSelector().resourceId("${PKG}:id/igds_headline_secondary_action_text_button").descriptionMatches("${labelRe("Not now", "Agora não", "Ahora no")}")`], 500);
    if (notNow) { await notNow.click(); await sleep(2500); continue; }
    await sleep(1000);
  }
}

/**
 * Never restarts Instagram: that could cut off the upload. The reel counts as posted when the
 * profile has one more post and the newest reel shows this caption.
 */
async function confirmPosted(s: Browser, username: string, content: PostContent, before: number) {
  const deadline = Date.now() + confirmMs((await stat(content.filePath)).size);
  while (Date.now() < deadline) {
    await sleep(5000);
    await dismissSystemPrompts(s);
    await checkScreen(s, PKG);
    const tab = await findAny(s, [id("profile_tab")], 2000);
    if (!tab) { if ((await s.getCurrentPackage()) === PKG) await s.back(); continue; }
    await tab.click();
    await sleep(2000);
    if ((await profileUsername(s).catch(() => "")).toLowerCase() !== username.toLowerCase()) continue;
    if ((await postCount(s).catch(() => before)) <= before) continue;
    if (await newestReelHasCaption(s, content.caption)) return;
  }
  throw new Error("Share was pressed, but the reel hasn't shown up on the profile yet. Check Instagram before posting again.");
}

export async function newestReelHasCaption(s: Browser, caption: string): Promise<boolean> {
  const reelsTab = await findAny(s, [`android=new UiSelector().resourceId("${PKG}:id/profile_tab_icon_view").descriptionMatches("${labelRe("Reels")}")`], 3000);
  if (!reelsTab) return false;
  await reelsTab.click();
  await sleep(2000);
  // The first reel tile (a "Drafts" tile may come before it).
  const tile = await findAny(s, [id("preview_clip_thumbnail")], 4000);
  if (!tile) return false;
  const [loc, size] = await Promise.all([tile.getLocation(), tile.getSize()]);
  await tap(s, loc.x + size.width / 2, loc.y + size.height / 2);
  await sleep(2500);
  const shown = await reelCaption(s);
  await s.back();
  await sleep(1200);
  return sameCaption(shown, caption);
}

/** Caption of the reel open in the viewer. It sits in an unnamed element under the author row. */
export async function reelCaption(s: Browser): Promise<string> {
  const author = await findAny(s, [id("clips_author_info_component")], 3000);
  if (!author) return "";
  const [loc, size] = await Promise.all([author.getLocation(), author.getSize()]);
  const below = loc.y + size.height;
  for (const el of await s.$$('android=new UiSelector().descriptionMatches(".+")').getElements()) {
    const l = await el.getLocation();
    if (l.y >= below - 5 && l.y < below + 200 && l.x < 300) {
      const text = ((await el.getAttribute("content-desc")) ?? "").trim();
      if (text && !/^(traduzir|translate|ver tradução|see translation)/i.test(text)) return text;
    }
  }
  return "";
}
