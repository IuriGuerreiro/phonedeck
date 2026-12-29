import test from "node:test";
import assert from "node:assert/strict";
import type { Account } from "../src/api.ts";
import { destinationsFor } from "../src/features/posting/destinations.ts";
import { PLATFORMS } from "../src/data/platforms.ts";

function profile(id: number, platform: string, username = "studio") {
  return { id, platform, username, serial: "phone" } as Account;
}
test("two accounts on one phone keep distinct drafts and supported audiences", () => {
  const accounts = [profile(1, "tiktok"), profile(2, "instagram")];
  const targets = destinationsFor(accounts, () => "Desk", "private");
  assert.deepEqual(
    targets.map((d) => [d.key, d.visibility]),
    [
      ["1", "private"],
      ["2", "public"],
    ],
  );
  assert.deepEqual(
    destinationsFor(accounts, () => "Desk", "public").map((d) => d.visibility),
    ["public", "public"],
  );
});
test("a Facebook profile keeps its full name and can be private", () => {
  const [target] = destinationsFor([profile(4, "facebook", "Ana Silva")], () => "Desk", "private");
  assert.equal(target.label, "Ana Silva · Facebook · Desk");
  assert.equal(target.visibility, "private");
  assert.equal(target.adjustable, true);
});
test("a profile only appears once its phone adapter is registered", () => {
  const profiles = [profile(3, "example", "Alex Silva")];
  assert.deepEqual(
    destinationsFor(profiles, () => "Desk", "private"),
    [],
  );
  PLATFORMS.push({
    id: profiles[0].platform,
    label: "Example",
    handles: false,
    package: "example",
    visibilities: ["private", "public"],
  });
  try {
    const [target] = destinationsFor(profiles, () => "Desk", "private");
    assert.equal(target.label, "Alex Silva · Example · Desk");
    assert.equal(target.visibility, "private");
  } finally {
    PLATFORMS.pop();
  }
});
