import assert from "node:assert/strict";
import { test } from "node:test";

import { accountStats, topVideos } from "../src/stats.ts";
import type { Account, AccountSnapshot, Video } from "../src/types.ts";

const account = (id: number): Account => ({ id, serial: "p", platform: "tiktok", username: `u${id}`, status: "ok", note: null, lastWarmupAt: null, captchas7d: 0, errors7d: 0 });
const snap = (accountId: number, day: string, followers: number, likes: number | null = null): AccountSnapshot =>
  ({ accountId, capturedAt: `2026-06-${day}T12:00:00.000Z`, followers, following: 1, likes, posts: null });
const video = (id: string, views: number, likes: number | null = null): Video =>
  ({ platformVideoId: id, url: `https://x/${id}`, caption: id, views, likes, comments: null, shares: null, saves: null });

test("compares with the last count before the period", () => {
  const snapshots = [snap(1, "01", 10, 5), snap(1, "10", 20), snap(1, "20", 50, 9), snap(2, "20", 7)];
  const [one, two, three] = accountStats([account(1), account(2), account(3)], snapshots, 7, new Date("2026-06-20T13:00:00Z"));
  assert.equal(one.latest?.followers, 50);
  assert.equal(one.change?.followers, 30);
  assert.equal(one.change?.likes, null, "a missing count is unknown, not zero");
  assert.equal(two.change, null, "one count can't show a change");
  assert.equal(three.latest, null);
});

test("keeps the newest numbers per video and sorts unknown counts last", () => {
  const readings = [
    { id: 1, accountId: 1, capturedAt: "2026-06-01T12:00:00.000Z", videos: [video("a", 5, 0), video("b", 50)] },
    { id: 2, accountId: 1, capturedAt: "2026-06-02T12:00:00.000Z", videos: [video("a", 100, 0)] },
    { id: 3, accountId: 2, capturedAt: "2026-06-02T12:00:00.000Z", videos: [video("c", 999)] },
  ];
  assert.deepEqual(topVideos([account(1)], readings, "views").map((v) => v.views), [100, 50]);
  assert.deepEqual(topVideos([account(1)], readings, "likes").map((v) => v.likes), [0, null]);
});
