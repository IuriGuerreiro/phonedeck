import assert from "node:assert/strict";
import { test } from "node:test";
import { countInLabel, parseInstagramCount } from "../src/platforms/instagram.ts";

test("reads Instagram's short counts in Portuguese, English and Spanish", () => {
  const cases: [string, number][] = [
    ["0", 0], ["987", 987], ["1.234", 1234], ["1,234", 1234], ["131 m", 131_000], ["68,3 m", 68_300],
    ["2,6 M", 2_600_000], ["131K", 131_000], ["2.4M", 2_400_000], ["12,5 mil", 12_500], ["3,1 mi", 3_100_000],
  ];
  for (const [text, want] of cases) assert.equal(parseInstagramCount(text), want, text);
  assert.throws(() => parseInstagramCount("seguidores"));
});

test("reads the exact count inside an accessibility label", () => {
  assert.equal(countInLabel("O número de Gostos é 375481. Ver Gostos"), 375481);
  assert.equal(countInLabel("O número de comentários é 431. Ver comentários"), 431);
  assert.equal(countInLabel("1,234 likes"), 1234);
  assert.equal(countInLabel("Gosto"), null);
});

import { instagramVideoIdentity, viewsInLabel } from "../src/platforms/instagram-videos.ts";

test("reads reel views from the grid tile label", () => {
  assert.equal(viewsInLabel("Reel de socialmediaautomationqa. Número de visualizações: 0. Toca duas vezes"), 0);
  assert.equal(viewsInLabel("Reel by user123. Number of views: 12,345. Double tap"), 12345);
  assert.equal(viewsInLabel("Reel de user123"), null);
});

test("keeps only the permanent reel link", () => {
  assert.deepEqual(instagramVideoIdentity("https://www.instagram.com/reel/DgSzvYsocvD/?jplx=aG5h"), { platformVideoId: "DgSzvYsocvD", url: "https://www.instagram.com/reel/DgSzvYsocvD/" });
  assert.deepEqual(instagramVideoIdentity("https://instagram.com/reels/DgSzvYsocvD"), { platformVideoId: "DgSzvYsocvD", url: "https://www.instagram.com/reel/DgSzvYsocvD/" });
  assert.throws(() => instagramVideoIdentity("https://www.instagram.com/socialmediaautomationqa/"));
  assert.throws(() => instagramVideoIdentity("https://evil.com/reel/DgSzvYsocvD/"));
});
