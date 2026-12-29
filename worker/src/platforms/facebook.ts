// Facebook (com.facebook.katana). Tested on Android 13, app UI in Portuguese (Portugal).
// Resource ids are stripped from the app, so this matches on accessibility labels.
import type { Browser } from "../devices.ts";
import { checkScreen, parseScreen, readScreen } from "../screen-check.ts";
import { byDesc, dismissSystemPrompts, findAny, labelRe, sleep, swipeUp, tap, tapAny } from "../ui.ts";
import { prepareFacebookPost, publishFacebookPost, remoteVideo } from "./facebook-posting.ts";
import { headerCount, profileName, reelDetails, reelIdentity, reelTiles, switcherRows, unknownCount } from "./facebook-parse.ts";
import { NeedsAttention, type Platform } from "./types.ts";
import type { VideoMeasurement } from "./video-metrics.ts";

const PKG = "com.facebook.katana";
// "Perfil, separador 6 de 6". The tab word matters: a profile has its own "Reels, 3 de 3".
const tabBar = (...names: string[]) => [byDesc(`(?i)^(${names.join("|")}), (tab|separador|aba|guia|pestaña) .*`)];
const PROFILE_TAB = tabBar("Profile", "Perfil");
export const HOME_TAB = tabBar("Home", "Página inicial", "Inicio", "Início");
const REELS_TAB = tabBar("Reels", "Video", "Vídeo");
const PROFILE_TABS = [byDesc("(?i)^[^,]+, 1 (of|de) [0-9]+$")];
const NEW_REEL_TILE = [byDesc(labelRe("Create reel", "Criar reel", "Crear reel"))];
export const PROFILE_REELS = [byDesc("(?i)^reels, [0-9]+ (of|de) [0-9]+$")];
const SWITCHER = [byDesc(labelRe("Open profile switcher", "Opens profile switcher", "Abre o seletor de perfil", "Abrir seletor de perfil", "Abre el selector de perfiles"))];
const EDIT_PROFILE = [byDesc(labelRe("Edit profile", "Editar perfil"))];
const SEARCH = [byDesc(labelRe("Search", "Pesquisar", "Buscar"))];
const SEARCH_FIELD = ['android=new UiSelector().className("android.widget.EditText")'];
// Search results are grid cells: "Reel de <creator>,Há 5 sem,<caption>,…".
const RESULT = [byDesc("(?is)^reel (de|by|from) [^,]+,.+")];
export const PLAYER = [byDesc("(?i)^reel( (de|by|from) [^,]+)?$")];
const FOLLOW = [byDesc("(?i)^(follow|seguir) .+")];
const SHARE = [byDesc("(?i)^(share|partilhar|compartilhar|compartir)(,.*)?$")];
const COPY_LINK = [byDesc(labelRe("Copy link", "Copiar ligação", "Copiar link", "Copiar enlace"))];
const FOLLOWERS = /^(followers?|seguidor(es)?)$/i;
const FRIENDS = /^(friends?|amigos?)$/i;
const FOLLOWING = /^(following|a seguir|seguindo|seguidos|siguiendo)$/i;

export const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export async function nodes(s: Browser, allWindows = false) {
  const xml = allWindows ? await readScreen(s) : await s.getPageSource();
  return parseScreen(xml ?? "").filter((n) => n.pkg === PKG);
}

async function ensureForeground(s: Browser) {
  await s.activateApp(PKG);
  const deadline = Date.now() + 12_000;
  while ((await s.getCurrentPackage()) !== PKG && Date.now() < deadline) {
    if (await dismissSystemPrompts(s)) continue;
    await sleep(500);
  }
  await sleep(1000);
  await dismissSystemPrompts(s);
  if ((await s.getCurrentPackage()) !== PKG) throw new NeedsAttention("Facebook did not come to the foreground");
  await checkScreen(s, PKG);
}

/** Bring up a screen with the tab bar and return the wanted tab. Without `restart`, Facebook is never closed: it may be uploading. */
export async function goToTabs(s: Browser, tab: string[], restart = true) {
  await ensureForeground(s);
  let found = await findAny(s, tab, 3000);
  let seen: NeedsAttention["seen"];
  if (!found) {
    // Keep what was there: going back or restarting may close it before a person sees it.
    const xml = await checkScreen(s, PKG);
    seen = { xml: xml ?? undefined, png: await s.takeScreenshot().catch(() => undefined) };
    await s.back();
    found = await findAny(s, tab, 1500);
  }
  if (!found && !restart) throw new Error("Facebook's tab bar is not on screen");
  if (!found) {
    // Deep in a search, a reel or a profile: a fresh start always lands on the home feed.
    await s.terminateApp(PKG);
    await ensureForeground(s);
    found = await findAny(s, tab, 12_000);
  }
  if (!found) throw new NeedsAttention("Facebook's tab bar was not found (logged out or a popup is open?)", seen);
  return found;
}

/** Open the active profile and return its name. */
export async function openProfile(s: Browser, restart = true): Promise<string> {
  await (await goToTabs(s, PROFILE_TAB, restart)).click();
  // "Edit profile" only shows on your own profile, once it has loaded.
  let loaded = await findAny(s, EDIT_PROFILE, 10_000);
  if (!loaded) await checkScreen(s, PKG);
  if (!loaded && restart) {
    // Facebook sometimes starts with its tab bar under Android's buttons, where taps don't reach it. Seen on a real phone.
    await s.terminateApp(PKG);
    await (await goToTabs(s, PROFILE_TAB)).click();
    loaded = await findAny(s, EDIT_PROFILE, 10_000);
    if (!loaded) await checkScreen(s, PKG);
  }
  if (!loaded) throw new Error("Facebook profile did not load");
  await sleep(800);
  const name = profileName(await nodes(s));
  if (!name) throw new Error("Facebook profile name not found");
  return name;
}

async function openSwitcher(s: Browser) {
  await tapAny(s, SWITCHER, "the profile switcher", 5000);
  const { width } = await s.getWindowSize();
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    await sleep(800);
    // The sheet is a window of its own.
    const rows = switcherRows(await nodes(s, true), width);
    if (rows.length) return rows;
  }
  throw new Error("Facebook profile switcher did not open");
}

/** Search `keyword` in Reels and start playing the first result. */
async function openSearchResults(s: Browser, keyword: string) {
  await tapAny(s, SEARCH, "the Reels search button");
  const field = await findAny(s, SEARCH_FIELD, 6000);
  if (!field) throw new Error("Facebook search field did not open");
  await field.setValue(keyword);
  await sleep(500);
  await s.execute("mobile: performEditorAction", { action: "search" });
  const first = await findAny(s, RESULT, 12_000);
  if (!first) throw new Error(`No Facebook reels found for "${keyword}"`);
  await first.click();
  if (!(await findAny(s, PLAYER, 8000))) throw new Error(`Facebook did not open a reel from the "${keyword}" results`);
}

/** Copy the open reel's link and turn it into its permanent address. */
async function reelLink(s: Browser) {
  // So an older copied link can't be mistaken for this reel's.
  await s.setClipboard(Buffer.from("-").toString("base64"), "plaintext");
  await tapAny(s, SHARE, "the reel's share button");
  await tapAny(s, COPY_LINK, "Copy link", 6000);
  let link: string | undefined;
  for (let i = 0; i < 6 && !link; i++) {
    await sleep(500);
    link = Buffer.from(await s.getClipboard(), "base64").toString("utf8").match(/https:\/\/(?:[a-z0-9-]+\.)*facebook\.com\/\S+/i)?.[0];
  }
  if (!link) throw new Error("Facebook did not copy a reel link");
  if (/^\/reel\/\d+/.test(new URL(link).pathname)) return reelIdentity(link);
  // Short links (/share/r/…) redirect once to the reel. Following further could end on a login page.
  const response = await fetch(link, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  const target = response.headers.get("location");
  if (!target) throw new Error("Facebook's short link did not lead to a reel");
  return reelIdentity(new URL(target, link).href);
}

/** The share sheet stays open after copying, over the reel. */
async function closeShareSheet(s: Browser) {
  for (let i = 0; i < 2; i++) {
    if (await findAny(s, PLAYER, 1000)) return;
    await s.back();
    await sleep(1000);
  }
  if (!(await findAny(s, PLAYER, 3000))) throw new Error("Facebook did not return to the reel after copying its link");
}

/** Back from the player, which can take more than one step. */
export async function backToGrid(s: Browser): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    await s.back();
    await sleep(1500);
    if (reelTiles(await nodes(s)).length) return true;
  }
  return false;
}

/** Drag the grid by part of the screen. Stops before letting go, so it doesn't fly past a row. */
async function dragGrid(s: Browser, from: number, to: number) {
  const { width, height } = await s.getWindowSize();
  const x = Math.round(width / 2);
  await s.action("pointer", { parameters: { pointerType: "touch" } })
    .move({ x, y: Math.round(height * from) }).down().pause(50)
    .move({ x, y: Math.round(height * to), duration: 500 }).pause(200).up().perform();
  await sleep(1500);
}

/** Open the Reels tab of the profile on screen. False when the profile has no reels. */
export async function openReelsGrid(s: Browser): Promise<boolean> {
  const tab = await findAny(s, PROFILE_REELS, 8000);
  if (!tab) {
    // The other tabs are there, so the profile has loaded and just has no reels.
    if (await findAny(s, PROFILE_TABS, 1000)) return false;
    throw new Error("The Facebook profile's tabs did not load");
  }
  await tab.click();
  const deadline = Date.now() + 10_000;
  while (true) {
    await sleep(2500);
    if (reelTiles(await nodes(s)).length) return true;
    if (Date.now() < deadline) continue;
    if (await findAny(s, NEW_REEL_TILE, 1000)) return false;
    // A card above the tabs can push the grid, or the note that there are no reels, off the screen.
    await dragGrid(s, 0.7, 0.4);
    if (reelTiles(await nodes(s)).length) return true;
    if (await findAny(s, NEW_REEL_TILE, 1000)) return false;
    throw new Error("The Facebook profile's reels did not load");
  }
}

/** Views of the first `limit` reels in the grid on screen, in order. */
export async function gridViews(s: Browser, limit: number): Promise<(number | null)[]> {
  // Facebook can open the grid scrolled down.
  for (let i = 0; i < 40; i++) {
    const tiles = reelTiles(await nodes(s));
    if (!tiles.length || tiles.some((t) => t.index === 1)) break;
    await dragGrid(s, 0.4, 0.7);
  }
  const seen = new Map<number, { views: number | null; height: number }>();
  let lastPage = "";
  let still = 0;
  for (let i = 0; i < 40; i++) {
    const tiles = reelTiles(await nodes(s));
    for (const { index, views, box } of tiles) {
      // A tile cut off by the screen may miss its number and only have the rounded label.
      const height = box[3] - box[1];
      if (height > (seen.get(index)?.height ?? 0)) seen.set(index, { views, height });
    }
    const page = tiles.map((t) => `${t.index}:${t.box}`).join();
    // Twice the same: more reels may still be loading the first time.
    still = page === lastPage ? still + 1 : 0;
    if (seen.has(limit) || still === 2) {
      const count = Math.min(limit, Math.max(0, ...seen.keys()));
      return Array.from({ length: count }, (_, k) => {
        const tile = seen.get(k + 1);
        if (!tile) throw new Error("Some reels were missed on the Facebook profile");
        return tile.views;
      });
    }
    lastPage = page;
    await dragGrid(s, 0.7, 0.4);
  }
  throw new Error("The reels grid did not end");
}

/** Open the first reel of the grid on screen, scrolling up to it. */
export async function openFirstReel(s: Browser) {
  const { height } = await s.getWindowSize();
  const first = async () => reelTiles(await nodes(s)).find((t) => t.index === 1);
  let missed = 0;
  for (let i = 0; i < 40; i++) {
    const tile = await first();
    // Below ~0.86 the tab bar covers the tiles.
    if (tile && tile.box[1] < height * 0.8 && tile.box[3] > height * 0.25) {
      // The profile moves its content down while it loads.
      await sleep(700);
      if ((await first())?.box.join() !== tile.box.join()) continue;
      await tap(s, (tile.box[0] + tile.box[2]) / 2, (Math.max(tile.box[1], height * 0.15) + Math.min(tile.box[3], height * 0.85)) / 2);
      if (await findAny(s, PLAYER, 8000)) { await sleep(1000); return; }
      if (++missed === 3 || !(await first())) throw new Error("Facebook did not open the reel");
      continue;
    }
    if (tile && tile.box[1] >= height * 0.8) await dragGrid(s, 0.7, 0.4);
    else await dragGrid(s, 0.4, 0.7);
  }
  throw new Error("The first reel was not found on the Facebook profile");
}

/** What the open reel shows, once it has loaded. */
export async function openReelDetails(s: Browser, owner: string, views: number) {
  let details = reelDetails(await nodes(s), views);
  // Still loading. A reel without a caption costs the full wait.
  for (let i = 0; i < 6 && !details?.caption; i++) {
    await sleep(1000);
    details = reelDetails(await nodes(s), views);
  }
  if (!details) throw new Error("Could not read the open reel");
  if (details.owner && !same(details.owner, owner)) throw new Error("The reel belongs to a different Facebook profile");
  return details;
}

export async function nextReel(s: Browser) {
  await swipeUp(s);
  await sleep(2500);
}

/**
 * Collect reels from the profile on screen, in grid order. Views are only on the grid, the rest only in the player.
 * Swipes from reel to reel: opening them one by one sometimes shows another reel (seen on a real phone).
 */
export async function readProfileReels(s: Browser, owner: string, limit = 12, stopped = () => false): Promise<VideoMeasurement[]> {
  if (!(await openReelsGrid(s))) return [];
  // Some may be private. Looking at twice as many keeps a profile full of those from taking forever.
  const views = await gridViews(s, limit * 2);
  await openFirstReel(s);
  const videos: VideoMeasurement[] = [];
  let last: { id: string | null; shown: string } | null = null;
  for (let i = 0; i < views.length && videos.length < limit; i++) {
    if (i) await nextReel(s);
    const seen = views[i];
    let details, identity, shown;
    for (let attempt = 0; ; attempt++) {
      if (stopped()) throw new Error("Video collection stopped");
      await checkScreen(s, PKG);
      details = await openReelDetails(s, owner, seen ?? 0);
      // A reel only its owner can see has no Share button, so no link to track it by.
      identity = (await findAny(s, SHARE, 2000)) ? await reelLink(s) : null;
      if (identity) await closeShareSheet(s);
      shown = JSON.stringify([details.caption, details.likes, details.comments]);
      if (!identity || identity.platformVideoId !== last?.id) break;
      // The swipe didn't register.
      if (attempt === 2) throw new Error("Facebook did not move on to the next reel");
      await nextReel(s);
    }
    // Two private reels that look the same, or a swipe that didn't register: from here on the views could be another reel's.
    if (!identity && last && !last.id && last.shown === shown) break;
    last = { id: identity?.platformVideoId ?? null, shown };
    if (identity && seen !== null) videos.push({ ...identity, caption: details.caption, views: seen, likes: details.likes, comments: details.comments, shares: details.shares, saves: details.saves });
  }
  return videos;
}

export const facebook: Platform = {
  id: "facebook",
  label: "Facebook",
  package: PKG,
  upright: true,
  doubleTapLikes: true,
  // Wrapped, because facebook-posting.ts also imports this file and may not have loaded yet.
  visibilities: ["private", "public"],
  remoteVideo: (postId) => remoteVideo(postId),
  preparePost: (...args) => prepareFacebookPost(...args),
  publishPost: (...args) => publishFacebookPost(...args),

  async openFeed(s, keyword) {
    await (await goToTabs(s, REELS_TAB)).click();
    await sleep(2500);
    if (keyword) await openSearchResults(s, keyword);
    else await findAny(s, PLAYER, 8000);
  },

  async isOnFeed(s) {
    await dismissSystemPrompts(s);
    if ((await s.getCurrentPackage()) !== PKG) return false;
    return !!(await findAny(s, PLAYER, 3000));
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
    const active = await openProfile(s);
    const names = (await openSwitcher(s)).map((r) => r.name);
    await s.back();
    return [active, ...names.filter((n) => !same(n, active))];
  },

  async switchAccount(s, username) {
    const active = await openProfile(s);
    // Also when the name already matches: another profile may have the same one.
    const target = (await openSwitcher(s)).find((r) => same(r.name, username));
    if (target?.twice) {
      await s.back();
      throw new Error(`This phone has two Facebook profiles called ${username}, so Tapfleet can't tell them apart. Rename one on Facebook, then sync accounts again.`);
    }
    if (same(active, username)) { await s.back(); return; }
    if (!target) {
      await s.back();
      throw new Error(`${username} is not logged in on this phone's Facebook`);
    }
    await tap(s, (target.box[0] + target.box[2]) / 2, (target.box[1] + target.box[3]) / 2);
    // Switching reloads the app.
    await sleep(5000);
    await checkScreen(s, PKG);
    if (!same(await openProfile(s), username)) throw new NeedsAttention(`Facebook did not finish switching to ${username}`);
  },

  async readAccountStats(s) {
    const username = await openProfile(s);
    // The counts can come in after the name.
    let screen = await nodes(s);
    for (let i = 0; i < 4; i++) {
      await sleep(1500);
      const before = JSON.stringify(screen.map((n) => [n.text, n.desc]));
      screen = await nodes(s);
      if (JSON.stringify(screen.map((n) => [n.text, n.desc])) === before) break;
    }
    // Facebook leaves out counts that are zero. Personal profiles show friends instead of
    // followers, and friends follow each other, so they count the same here.
    const followers = headerCount(screen, FOLLOWERS) ?? headerCount(screen, FRIENDS);
    const tabs = screen.find((n) => /, 1 (of|de) \d+$/i.test(n.desc));
    const unknown = followers === null ? unknownCount(screen, tabs?.box[1] ?? 0) : null;
    if (!tabs || unknown) throw new Error(unknown ? `Could not tell what "${unknown}" on the Facebook profile means` : "The Facebook profile did not load");
    return {
      username,
      followers: followers ?? 0,
      following: headerCount(screen, FOLLOWING) ?? 0,
      likes: null, posts: null,
    };
  },

  async readVideos(s, username, stopped) {
    const active = await openProfile(s);
    if (!same(active, username)) throw new Error("Facebook profile does not match the requested account");
    return readProfileReels(s, username, 12, stopped);
  },
};
