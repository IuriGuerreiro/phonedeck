// Instagram (com.instagram.android). Tested on Android 13, app 457, UI in Portuguese.
// Instagram's resource ids are readable and stable (e.g. "profile_tab"), so this matches on them
// and falls back to labels only where there is no id.
import type { Browser } from "../devices.ts";
import { checkScreen } from "../screen-check.ts";
import { byDesc, dismissSystemPrompts, findAny, labelRe, sleep, tap, tapAny } from "../ui.ts";
import { prepareInstagramPost, publishInstagramPost } from "./instagram-posting.ts";
import { readInstagramVideos } from "./instagram-videos.ts";
import { NeedsAttention, type Platform } from "./types.ts";

export const PKG = "com.instagram.android";
export const id = (name: string) => `id=${PKG}:id/${name}`;

const FEED_TAB = [id("feed_tab")];
const REELS_TAB = [id("clips_tab")];
const SEARCH_TAB = [id("search_tab")];
export const PROFILE_TAB = [id("profile_tab")];
const PROFILE_USERNAME = [id("action_bar_title")];
const SWITCHER_OPENER = [id("action_bar_username_container"), id("action_bar_title")];
const ADD_ACCOUNT_LABELS = ["Add account", "Add Instagram account", "Adicionar Instagram", "Adicionar conta", "Añadir cuenta", "Agregar cuenta"];
const ADD_ACCOUNT = [byDesc(labelRe(...ADD_ACCOUNT_LABELS))];
const SEARCH_BOX = [id("action_bar_search_edit_text")];
const SEARCH_FIELD = ['android=new UiSelector().className("android.widget.EditText")'];
const RESULT_REEL = `android=new UiSelector().resourceId("${PKG}:id/grid_card_layout_container").descriptionMatches("(?i)^(reel|clip)\\b.*")`;
export const REEL_VIDEO = [id("clips_video_container")];
const FOLLOW = [`android=new UiSelector().resourceId("${PKG}:id/inline_follow_button").textMatches("${labelRe("Follow", "Seguir")}")`];
/** Instagram usernames: letters, digits, periods and underscores, up to 30. */
const USERNAME = /^[A-Za-z0-9._]{1,30}$/;

/**
 * Instagram counts. Portuguese writes "131 m" for 131 thousand and "2,4 M" for 2.4 million,
 * English "131K" and "2.4M", Spanish "131 mil" and "2,4 M". Plain numbers may use "." or ","
 * between thousands ("1.234", "1,234").
 */
export function parseInstagramCount(text: string): number {
  const t = text.trim().replace(/\s+/g, "");
  const match = t.match(/^(\d+(?:[.,]\d+)*)(k|K|m|M|mil|mi|B|bi)?$/);
  if (!match) throw new Error(`Unrecognized Instagram count: ${text}`);
  const [, digits, suffix] = match;
  const scale = !suffix ? 1 : suffix === "M" || suffix === "mi" ? 1e6 : suffix === "B" || suffix === "bi" ? 1e9 : 1e3;
  const numeric = suffix ? digits.replace(",", ".") : digits.replace(/[.,]/g, "");
  const value = Math.round(Number(numeric) * scale);
  if (!Number.isSafeInteger(value)) throw new Error(`Invalid Instagram count: ${text}`);
  return value;
}

/** The exact number inside a label like "O número de Gostos é 375481. Ver Gostos" or "1,234 likes". */
export function countInLabel(label: string): number | null {
  const match = label.match(/(?:^|\s)(\d+(?:[.,\s]\d{3})*)(?=[\s.,]|$)/);
  return match ? Number(match[1].replace(/[.,\s]/g, "")) : null;
}

async function ensureForeground(s: Browser) {
  await s.activateApp(PKG);
  // A cold start can take several seconds.
  const deadline = Date.now() + 12_000;
  while ((await s.getCurrentPackage()) !== PKG && Date.now() < deadline) await sleep(500);
  await sleep(1000);
  if (await dismissSystemPrompts(s)) await sleep(500);
  if ((await s.getCurrentPackage()) !== PKG) throw new NeedsAttention("Instagram did not come to the foreground");
  await checkScreen(s, PKG);
}

/** Bring Instagram to its main screens (the tab bar is showing). */
export async function goHome(s: Browser) {
  await ensureForeground(s);
  if (await findAny(s, FEED_TAB, 3000)) return;
  // Keep what was there: going back or restarting may close it before a person sees it.
  const xml = await checkScreen(s, PKG);
  const png = await s.takeScreenshot().catch(() => undefined);
  const seen: NeedsAttention["seen"] = { xml: xml ?? undefined, png };
  // Deep in a reel, a search or a sheet: a few Backs usually reach the tabs.
  for (let i = 0; i < 3; i++) {
    await s.back();
    await sleep(800);
    if ((await s.getCurrentPackage()) !== PKG) break;
    if (await findAny(s, FEED_TAB, 1500)) return;
  }
  await s.terminateApp(PKG);
  await ensureForeground(s);
  if (!(await findAny(s, FEED_TAB, 8000))) throw new NeedsAttention("Instagram tabs not found (logged out or a popup is open?)", seen);
}

export async function openProfile(s: Browser) {
  await goHome(s);
  await tapAny(s, PROFILE_TAB, "the Profile tab");
  await sleep(1500);
  await checkScreen(s, PKG);
}

/** The username shown at the top of the open profile. */
export async function profileUsername(s: Browser): Promise<string> {
  const el = await findAny(s, PROFILE_USERNAME, 5000);
  if (!el) throw new Error("Instagram profile username not found");
  return (await el.getText()).trim();
}

async function openSwitcher(s: Browser) {
  await openProfile(s);
  await tapAny(s, SWITCHER_OPENER, "the account switcher");
  await sleep(1500);
  if (!(await findAny(s, ADD_ACCOUNT, 4000))) {
    await s.back();
    throw new Error("Instagram account switcher did not open");
  }
}

/** Rows of the open switcher. Facebook profiles listed below are left out. */
async function sheetAccounts(s: Browser): Promise<{ name: string; selected: boolean; x: number; y: number }[]> {
  // Account rows are ViewGroups; buttons in the sheet (e.g. "Ignorar") are not.
  const rows = await s.$$('android=new UiSelector().className("android.view.ViewGroup").descriptionMatches(".+")').getElements();
  const out: { name: string; selected: boolean; x: number; y: number }[] = [];
  for (const r of rows) {
    const desc = ((await r.getAttribute("content-desc")) ?? "").trim();
    // "user" or "user, 2 notificações". Facebook rows say "Name, Conta FACEBOOK, …".
    const name = desc.split(",")[0].trim();
    if (!USERNAME.test(name) || /facebook/i.test(desc) || ADD_ACCOUNT_LABELS.some((l) => l.toLowerCase() === desc.toLowerCase())) continue;
    if (out.some((o) => o.name === name)) continue;
    const [loc, size] = await Promise.all([r.getLocation(), r.getSize()]);
    out.push({ name, selected: (await r.getAttribute("selected")) === "true", x: loc.x + size.width / 2, y: loc.y + size.height / 2 });
  }
  return out;
}

/** Search `keyword` and start playing the first reel in the results. */
async function openSearchResults(s: Browser, keyword: string) {
  await tapAny(s, SEARCH_TAB, "the Search tab");
  await sleep(1500);
  await tapAny(s, SEARCH_BOX, "the search box", 5000);
  const field = await findAny(s, SEARCH_FIELD, 5000);
  if (!field) throw new Error("Instagram search field did not open");
  await field.clearValue();
  await field.setValue(keyword);
  await sleep(600);
  await s.execute("mobile: performEditorAction", { action: "search" });
  await sleep(3000);
  let first = await findAny(s, [RESULT_REEL], 4000);
  if (!first) {
    // A sheet (e.g. "Meet Meta AI" with its terms) can cover the results. Back closes it
    // without agreeing to anything.
    await checkScreen(s, PKG);
    await s.back();
    await sleep(1500);
    first = await findAny(s, [RESULT_REEL], 6000);
  }
  if (!first) throw new Error(`No Instagram reels found for "${keyword}"`);
  // A click on the container does nothing; tap the middle of the tile instead.
  const [loc, size] = await Promise.all([first.getLocation(), first.getSize()]);
  await tap(s, loc.x + size.width / 2, loc.y + size.height / 2);
  await sleep(3000);
  if (!(await findAny(s, REEL_VIDEO, 5000))) throw new Error(`Instagram did not open a reel from the "${keyword}" results`);
}

export const instagram: Platform = {
  id: "instagram",
  label: "Instagram",
  package: PKG,
  // Double-tapping a reel likes it.
  doubleTapLikes: true,
  // Instagram has no "only you" post.
  visibilities: ["public"],
  preparePost: prepareInstagramPost,
  publishPost: publishInstagramPost,

  async openFeed(s, keyword) {
    await goHome(s);
    if (keyword) return openSearchResults(s, keyword);
    await tapAny(s, REELS_TAB, "the Reels tab");
    await sleep(2500);
    if (!(await findAny(s, REEL_VIDEO, 6000))) throw new Error("Instagram Reels did not start playing");
  },

  async isOnFeed(s) {
    if (await dismissSystemPrompts(s)) await s.back();
    if ((await s.getCurrentPackage()) !== PKG) return false;
    return !!(await findAny(s, REEL_VIDEO, 2000));
  },

  async follow(s) {
    const btn = await findAny(s, FOLLOW, 1000);
    if (!btn) return false;
    await checkScreen(s, PKG);
    await btn.click();
    await sleep(800);
    await checkScreen(s, PKG);
    return true;
  },

  async listAccounts(s) {
    await openSwitcher(s);
    const accounts = await sheetAccounts(s);
    await s.back();
    await sleep(500);
    accounts.sort((a, b) => Number(b.selected) - Number(a.selected));
    return accounts.map((a) => a.name);
  },

  async switchAccount(s, username) {
    await openProfile(s);
    if ((await profileUsername(s)).toLowerCase() === username.toLowerCase()) return;
    await openSwitcher(s);
    const target = (await sheetAccounts(s)).find((a) => a.name.toLowerCase() === username.toLowerCase());
    if (!target) {
      await s.back();
      throw new Error(`@${username} is not logged in on this phone's Instagram`);
    }
    if (target.selected) {
      // Already active (the profile header was still loading): tapping it does nothing.
      await s.back();
      await sleep(500);
      return;
    }
    await tap(s, target.x, target.y);
    // Switching reloads the app; wait for the profile to show the new account.
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      await sleep(1500);
      await checkScreen(s, PKG);
      const shown = await findAny(s, PROFILE_USERNAME, 1500);
      if (shown && (await shown.getText()).trim().toLowerCase() === username.toLowerCase()) return;
      if (!shown && (await findAny(s, PROFILE_TAB, 500))) await tapAny(s, PROFILE_TAB, "the Profile tab");
    }
    throw new NeedsAttention(`Instagram did not finish switching to @${username}`);
  },

  async readAccountStats(s) {
    await openProfile(s);
    const username = await profileUsername(s);
    const read = async (name: string) => {
      const el = await findAny(s, [id(`profile_header_familiar_${name}_value`), id(`row_profile_header_textview_${name}_count`)], 5000);
      if (!el) throw new Error(`Profile metric not found: ${name}`);
      return parseInstagramCount(await el.getText());
    };
    return { username, posts: await read("post_count"), followers: await read("followers"), following: await read("following"), likes: null };
  },

  readVideos: (s, username, stopped) => readInstagramVideos(s, username, 12, stopped),
};
