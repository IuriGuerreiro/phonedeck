// Per-reel numbers from the account's own profile (Reels tab). Instagram shows views on the
// grid tile and likes, comments, reposts and saves in the reel viewer. A count Instagram hides
// (it hides zeros and, if the owner chose, likes) is saved as null, not 0.
import type { Browser } from "../devices.ts";
import { checkScreen } from "../screen-check.ts";
import { byDesc, findAny, labelRe, sleep, swipeUp, tap } from "../ui.ts";
import { countInLabel, openProfile, profileUsername } from "./instagram.ts";
import { reelCaption } from "./instagram-posting.ts";
import type { VideoMeasurement } from "./video-metrics.ts";

const PKG = "com.instagram.android";
const id = (name: string) => `id=${PKG}:id/${name}`;
const REELS_TAB = `android=new UiSelector().resourceId("${PKG}:id/profile_tab_icon_view").descriptionMatches("${labelRe("Reels")}")`;
const TILE = id("preview_clip_thumbnail");
const COPY_LINK = [byDesc(labelRe("Copy link", "Copiar ligação", "Copiar link", "Copiar enlace"))];

/** "Reel de user. Número de visualizações: 1234. …" → 1234. */
export function viewsInLabel(label: string): number | null {
  const match = label.match(/(?:visualiza[çc][õo]es|views|reprodu[çc][õo]es|plays|reproducciones)\D{0,4}(\d+(?:[.,\s]\d{3})*)/i);
  return match ? Number(match[1].replace(/[.,\s]/g, "")) : null;
}

/** The permanent link and id of a reel from a copied share link (tracking parameters dropped). */
export function instagramVideoIdentity(link: string): { platformVideoId: string; url: string } {
  const url = new URL(link);
  if (url.protocol !== "https:" || !/^(www\.)?instagram\.com$/.test(url.hostname)) throw new Error("The copied link is not an Instagram reel");
  const match = url.pathname.match(/^\/(reel|reels|p)\/([A-Za-z0-9_-]{5,64})\/?$/);
  if (!match) throw new Error("Instagram did not give a permanent reel link");
  const kind = match[1] === "p" ? "p" : "reel";
  return { platformVideoId: match[2], url: `https://www.instagram.com/${kind}/${match[2]}/` };
}

async function metric(s: Browser, name: string): Promise<number | null> {
  const el = await findAny(s, [id(name)], 800);
  return el ? countInLabel((await el.getAttribute("content-desc")) || (await el.getText())) : null;
}

/** Read the reel open in the viewer. Leaves the viewer open. */
async function readOpenReel(s: Browser, username: string, views: number): Promise<VideoMeasurement> {
  const author = await findAny(s, [id("clips_author_username")], 5000);
  if (!author) throw new Error("Instagram did not open the reel");
  if ((await author.getText()).trim().toLowerCase() !== username.toLowerCase()) throw new Error("The reel belongs to a different Instagram account");
  const [likes, comments, shares, saves] = [await metric(s, "like_count"), await metric(s, "comment_count"), await metric(s, "ufi_text_component"), await metric(s, "save_count")];
  const caption = (await reelCaption(s)).replace(/\s*…$/, "");
  const share = await findAny(s, [id("direct_share_button")], 3000);
  if (!share) throw new Error("Could not find the reel's Share button");
  await share.click();
  const copy = await findAny(s, COPY_LINK, 5000);
  if (!copy) throw new Error("Could not find Copy link on Instagram");
  await copy.click();
  await sleep(1000);
  const copied = Buffer.from(await s.getClipboard(), "base64").toString("utf8");
  await s.back(); // the share sheet stays open after copying
  await sleep(800);
  const link = copied.match(/https:\/\/(?:www\.)?instagram\.com\/[^\s]+/i)?.[0];
  if (!link) throw new Error("Instagram did not copy a reel link");
  return { ...instagramVideoIdentity(link), caption, views, likes, comments, shares, saves };
}

export async function readInstagramVideos(s: Browser, username: string, limit = 12, stopped = () => false): Promise<VideoMeasurement[]> {
  await openProfile(s);
  if ((await profileUsername(s)).toLowerCase() !== username.toLowerCase()) throw new Error("Instagram profile does not match the requested account");
  const tab = await findAny(s, [REELS_TAB], 4000);
  if (!tab) throw new Error("Instagram profile Reels tab not found");
  await tab.click();
  await sleep(2500);
  const videos: VideoMeasurement[] = [];
  const seen = new Set<string>();
  let lastPage = "";
  for (let page = 0; page < 6 && videos.length < limit; page++) {
    if (stopped()) throw new Error("Video collection stopped");
    const tiles: { x: number; y: number; views: number }[] = [];
    for (const el of await s.$$(TILE).getElements()) {
      const [loc, size, desc] = await Promise.all([el.getLocation(), el.getSize(), el.getAttribute("content-desc")]);
      const views = viewsInLabel(desc ?? "");
      // Only whole tiles above the tab bar; the label holds the view count.
      if (views === null || size.height < 200) continue;
      tiles.push({ x: loc.x + size.width / 2, y: loc.y + size.height / 2, views });
    }
    if (!tiles.length) {
      if (page === 0 && !videos.length) return []; // no reels yet
      break;
    }
    const signature = JSON.stringify(tiles);
    if (signature === lastPage) break;
    lastPage = signature;
    for (const tile of tiles) {
      if (stopped()) throw new Error("Video collection stopped");
      if (videos.length >= limit) break;
      await tap(s, tile.x, tile.y);
      await sleep(2500);
      await checkScreen(s, PKG);
      const video = await readOpenReel(s, username, tile.views);
      if (!seen.has(video.platformVideoId)) {
        seen.add(video.platformVideoId);
        videos.push(video);
      }
      await s.back();
      await sleep(1200);
      if (!(await findAny(s, [TILE], 4000))) throw new Error("Instagram did not return to the Reels grid");
    }
    if (videos.length >= limit) break;
    await swipeUp(s, 350);
    await sleep(1200);
  }
  return videos;
}
