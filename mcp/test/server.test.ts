// Starts the real MCP server over stdio, against a stand-in for the app.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const TOKEN = "test-token";
const account = { id: 1, serial: "phone", platform: "tiktok", username: "one", status: "ok", note: null, lastWarmupAt: "2026-06-01 10:00:00", captchas7d: 0, errors7d: 0 };
const plan = { postId: 7, accountId: 1, username: "one", serial: "phone", platform: "tiktok", name: "a.mp4", caption: "Hi", visibility: "public", runAt: 1_800_000_000, approved: false, status: "scheduled", note: null, postStatus: "draft" };
const post = { id: 7, accountId: 1, username: "one", platform: "tiktok", name: "a.mp4", caption: "Hi", visibility: "public", bytes: 5, status: "draft", error: null, createdAt: "2026-06-01T10:00:00.000Z" };
const replies: Record<string, unknown> = {
  list_accounts: [account],
  list_posts: [{ ...post, id: 8, status: "uncertain" }, post],
  list_scheduled_posts: [plan, { ...plan, postId: 6, status: "posted", approved: true }, { ...plan, postId: 5, status: "failed", approved: true, postStatus: "uncertain" }],
  schedule_post: plan,
  create_draft: { postId: 9 },
  cancel_scheduled_post: null,
};

let dir: string, file: string, app: Server, client: Client;
let calls: { name: string; args: Record<string, unknown> }[] = [];

before(async () => {
  app = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const name = req.url!.slice(1);
    calls.push({ name, args: JSON.parse(body) });
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return res.writeHead(401).end("Missing or wrong token");
    if (!(name in replies)) return res.writeHead(400).end(`Not available to assistants: ${name}`);
    res.end(JSON.stringify(replies[name]));
  });
  await new Promise<void>((done) => app.listen(0, "127.0.0.1", done));
  dir = await mkdtemp(join(tmpdir(), "tapfleet-mcp-"));
  file = join(dir, "mcp.json");
  client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../src/main.ts", import.meta.url))],
    env: { ...getDefaultEnvironment(), TAPFLEET_MCP_FILE: file, TZ: "Europe/Lisbon" },
  }));
});
after(async () => {
  await client.close();
  app.close();
  await rm(dir, { recursive: true });
});

const connect = (token = TOKEN) => writeFile(file, JSON.stringify({ url: `http://127.0.0.1:${(app.address() as AddressInfo).port}`, token }));

async function use(name: string, args: Record<string, unknown> = {}) {
  calls = [];
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as { text: string }[])[0].text;
  return { error: r.isError === true, text, data: r.isError ? null : JSON.parse(text) };
}

test("says the app is closed when it is, and works once it starts", async () => {
  const closed = await use("list_accounts");
  assert.ok(closed.error);
  assert.match(closed.text, /isn't running/);
  await connect();
  const open = await use("list_accounts");
  assert.equal(open.data.accounts[0].username, "one");
  assert.equal(open.data.accounts[0].lastWarmupAt, "2026-06-01T11:00:00+01:00");
});

test("offers no way to post now, approve or change settings", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "cancel_scheduled_post", "create_draft", "get_account_stats", "get_activity", "get_status", "get_video_stats",
    "list_accounts", "list_devices", "list_posts", "list_scheduled_posts", "schedule_post",
  ]);
  const writes = tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name).sort();
  assert.deepEqual(writes, ["cancel_scheduled_post", "create_draft", "schedule_post"]);
});

test("schedules in this PC's time zone, or the one given", async () => {
  await connect();
  const summer = await use("schedule_post", { postId: 7, time: "2027-07-01T09:00" });
  assert.deepEqual(calls, [{ name: "schedule_post", args: { postId: 7, runAt: Date.UTC(2027, 6, 1, 8) / 1000 } }]);
  assert.equal(summer.data.scheduled.status, "needs_approval");
  assert.match(summer.data.next, /NOT be published until the user approves/);
  await use("schedule_post", { postId: 7, time: "2027-07-01T09:00:00-05:00" });
  assert.equal(calls[0].args.runAt, Date.UTC(2027, 6, 1, 14) / 1000);
});

test("rejects unclear times and unknown fields before they reach the app", async () => {
  await connect();
  for (const time of ["tomorrow", "2027-07-01", "2027-02-31T09:00", "2027-07-01T25:00"]) {
    assert.ok((await use("schedule_post", { postId: 7, time })).error, time);
    assert.equal(calls.length, 0, time);
  }
  assert.ok((await use("schedule_post", { postId: 7, time: "2027-07-01T09:00", approved: true })).error);
  assert.ok((await use("create_draft", { accountId: 1, videoPath: "/a.mp4", caption: "Hi" })).error, "visibility is never guessed");
  assert.equal(calls.length, 0);
});

test("filters posts and past plans", async () => {
  await connect();
  assert.deepEqual((await use("list_posts", { show: "drafts" })).data.posts.map((p: { id: number }) => p.id), [7]);
  assert.deepEqual((await use("list_scheduled_posts")).data.scheduledPosts.map((p: { postId: number }) => p.postId), [7]);
  const all = (await use("list_scheduled_posts", { includePast: true })).data.scheduledPosts;
  assert.deepEqual(all.map((p: { status: string }) => p.status), ["needs_approval", "posted", "check_by_hand"]);
});

test("finds videos in the home folder", async () => {
  await connect();
  await use("create_draft", { accountId: 1, videoPath: "~/Videos/a.mp4", caption: "Hi", visibility: "private" });
  assert.equal(calls[0].args.path, `${homedir()}/Videos/a.mp4`);
});

test("passes the app's own errors on", async () => {
  await connect("old");
  const r = await use("list_accounts");
  assert.ok(r.error);
  assert.match(r.text, /wrong token/);
});
