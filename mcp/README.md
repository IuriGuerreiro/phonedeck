# Tapfleet MCP server

Lets an AI assistant see your Tapfleet accounts, phones and statistics, save drafts and schedule posts.

## Set up

1. Run `npm run setup` in the repo (needs Node 24+), then start Tapfleet.
2. In Tapfleet, open **Settings → Assistants** and turn on **Allow assistants**.
3. Connect your assistant on the same PC. Use the full path to `mcp/src/main.ts`.

Claude Code (Settings → Assistants shows this with the path filled in):

```sh
claude mcp add --scope user tapfleet -- node /path/to/SocialMediaAutomation/mcp/src/main.ts
```

Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.tapfleet]
command = "node"
args = ["/path/to/SocialMediaAutomation/mcp/src/main.ts"]
```

Claude Desktop and most others, in their MCP config file:

```json
{ "mcpServers": { "tapfleet": { "command": "node", "args": ["/path/to/SocialMediaAutomation/mcp/src/main.ts"] } } }
```

There is no token to copy: the server reads it from Tapfleet's data folder. If yours isn't the
default one, set `TAPFLEET_MCP_FILE` to its `mcp.json`.

## Try it

- "Which TikTok accounts do I have, and is every phone connected?"
- "How did my followers change in the last 30 days? What are my five best videos?"
- "Schedule ~/Videos/spring.mp4 on @demo for tomorrow at 18:30, only visible to me. Caption: Spring is here #spring"
- "What is scheduled this week? Cancel Friday's post."

## Tools

| Tool | What it does |
| --- | --- |
| `get_status` | Local time, whether posting works right now, running jobs, open alerts |
| `list_devices`, `list_accounts` | Phones and accounts |
| `list_posts` | Drafts and posts |
| `list_scheduled_posts` | What is planned, and why a post is waiting |
| `get_account_stats` | Followers, likes and posts, with the change over a period |
| `get_video_stats` | Best videos by views, likes, comments, shares or saves |
| `get_activity` | Warm-up minutes and latest jobs |
| `create_draft` | Saves an MP4 from this PC as a draft |
| `schedule_post` | Plans a draft, or moves it to another time |
| `cancel_scheduled_post` | Stops a planned post; the draft stays |

Statistics are the ones Tapfleet last collected. The assistant can't start a new collection.

## Safety

- **Public posts wait for you.** Approve them on the **Posting** page. Moving one asks again. You can switch
  this off in Settings → Assistants. Instagram posts are always public.
- **No other actions.** Assistants can't post at once, approve, delete, resolve alerts, run phone jobs or change settings.
- **This PC only.** The app listens on `127.0.0.1`, on a random port, separate from Web access. The token is new on
  every start, and only your user can read it.
- **Same checks as the Post now button.** A phone on hold or an account that needs attention doesn't post. Each plan runs
  once; a failed or unclear post is never retried on its own.
- **Limit:** an assistant that can also run commands as your user could use Tapfleet's files directly: its database, and the
  Web access token, which can do everything. Approval guards these tools, not your whole user account.

## When a post is due

Tapfleet must be running and the phone connected. If the phone is busy, unplugged or on hold, or the post isn't approved,
Tapfleet keeps trying for 30 minutes, then marks it **Missed**. Quiet hours only pause warm-ups, not posts.

## Develop

`npm test` starts the real server against a stand-in app. The rules are in `app/src-tauri/src/mcp.rs`, and scheduling is in
`app/src-tauri/src/post_schedule.rs`. Never print to stdout in `src/`: it carries the protocol.
