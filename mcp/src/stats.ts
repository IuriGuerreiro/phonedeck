// Turns the app's raw history into the numbers an assistant needs.
import { local, parseTime } from "./time.ts";
import type { Account, AccountSnapshot, Video, VideoReading } from "./types.ts";

export type Metric = "views" | "likes" | "comments" | "shares" | "saves";

const diff = (now: number | null, before: number | null) => (now === null || before === null ? null : now - before);

/** Latest numbers per account, and the change over the last `days` days. */
export function accountStats(accounts: Account[], snapshots: AccountSnapshot[], days: number, now = new Date()) {
  const from = now.getTime() - days * 86_400_000;
  return accounts.map((a) => {
    const base = { accountId: a.id, username: a.username, platform: a.platform };
    const own = snapshots.filter((s) => s.accountId === a.id);
    const latest = own.at(-1);
    if (!latest) return { ...base, latest: null, change: null };
    // The last count before the period starts; a newer account is compared with its first one.
    const start = own.findLast((s) => parseTime(s.capturedAt).getTime() <= from) ?? own[0];
    const { followers, following, likes, posts } = latest;
    return {
      ...base,
      latest: { capturedAt: local(latest.capturedAt), followers, following, likes, posts },
      change: start === latest ? null : {
        since: local(start.capturedAt),
        followers: followers - start.followers,
        following: following - start.following,
        likes: diff(likes, start.likes),
        posts: diff(posts, start.posts),
      },
    };
  });
}

/** Every known video with its newest numbers, best first. Unknown counts go last. */
export function topVideos(accounts: Account[], readings: VideoReading[], metric: Metric) {
  const latest = new Map<string, { account: Account; capturedAt: string; video: Video }>();
  for (const r of readings) {
    const account = accounts.find((a) => a.id === r.accountId);
    if (!account) continue;
    for (const video of r.videos) latest.set(`${account.platform}/${video.platformVideoId}`, { account, capturedAt: r.capturedAt, video });
  }
  return [...latest.values()]
    .sort((a, b) => (b.video[metric] ?? -1) - (a.video[metric] ?? -1))
    .map(({ account, capturedAt, video: { platformVideoId: _, caption, ...v } }) => ({
      accountId: account.id, username: account.username, platform: account.platform,
      ...v, caption: caption.slice(0, 200), capturedAt: local(capturedAt),
    }));
}
