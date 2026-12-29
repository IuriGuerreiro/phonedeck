import { test } from "node:test";
import assert from "node:assert/strict";
import { availability, runBatch, type Result } from "../src/features/accounts/batch.ts";
import type { Account, Alert, Device, LiveJob } from "../src/api.ts";

const phone: Device = { serial: "A", model: "Pixel", name: "Studio", state: "device" };
const account: Account = {
  id: 1,
  serial: "A",
  platform: "instagram",
  username: "studio",
  status: "ok",
  note: null,
  lastWarmupAt: null,
  captchas7d: 0,
  errors7d: 0,
};
const hold: Alert = {
  id: 1,
  serial: "A",
  platform: "tiktok",
  username: "travel",
  accountId: 2,
  kind: "logged_out",
  message: "Sign in",
  action: "warmup",
  label: null,
  hasScreenshot: false,
  createdAt: "",
  resolvedAt: null,
};
const busy: LiveJob = { serial: "A", runId: 1, action: "warmup", username: "travel", startedAt: 0, progress: null };

test("a hold blocks every account sharing the phone", () => {
  assert.equal(availability(account, phone, hold, undefined).reason, "Phone on hold");
  assert.equal(availability({ ...account, id: 2 }, phone, hold, undefined).reason, "Sign in needed");
});
test("only connected, idle phones with healthy account status are ready", () => {
  assert.equal(availability(account, phone, undefined, undefined).state, "ready");
  assert.equal(availability(account, undefined, undefined, undefined).state, "offline");
  assert.equal(availability(account, { ...phone, state: "offline" }, undefined, undefined).state, "offline");
  assert.equal(availability(account, phone, undefined, busy).state, "busy");
  assert.equal(availability({ ...account, status: "needs_attention" }, phone, undefined, undefined).state, "attention");
});
test("stop during sync prevents the next platform from starting even on error", async () => {
  const c = new AbortController();
  const started: number[] = [];
  const results: Result[] = [];
  const task = {
    label: "Sync",
    serial: "A",
    run: async () => {
      c.abort();
      throw new Error("Stopped");
    },
  };
  await runBatch(
    [task, task],
    c.signal,
    (_, i) => started.push(i),
    (r) => results.push(r),
  );
  assert.deepEqual(started, [0]);
  assert.equal(results.length, 1);
  assert.equal(results[0].failed, false);
  assert.equal(results[0].stopped, true);
});
test("keep individual successes and retry only failed operations", async () => {
  const c = new AbortController();
  const results: Result[] = [];
  let attempts = 0;
  const tasks = [
    {
      label: "Instagram",
      serial: "A",
      run: async () => {
        if (!attempts++) throw "Offline";
        return "Found @studio";
      },
    },
    { label: "TikTok", serial: "A", run: async () => "No accounts found" },
  ];
  await runBatch(
    tasks,
    c.signal,
    () => {},
    (r) => results.push(r),
  );
  assert.deepEqual(
    results.map((r) => r.failed),
    [true, false],
  );
  await runBatch(
    results.filter((r) => r.failed).map((r) => r.task),
    c.signal,
    () => {},
    (r) => results.push(r),
  );
  assert.equal(results.length, 3);
  assert.equal(results[2].message, "Found @studio");
});
test("a worker stop response ends the batch without counting a success", async () => {
  const results: Result[] = [];
  const task = { label: "Warm up", serial: "A", run: async () => null };
  await runBatch(
    [task, task],
    new AbortController().signal,
    () => {},
    (r) => results.push(r),
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].stopped, true);
  assert.equal(results[0].failed, false);
});
test("reserving one phone leaves the other available", () => {
  assert.equal(availability(account, phone, undefined, undefined, true).state, "busy");
  assert.equal(
    availability({ ...account, serial: "B" }, { ...phone, serial: "B" }, undefined, undefined, false).state,
    "ready",
  );
});
