// Calls the running Tapfleet app (app/src-tauri/src/mcp.rs). The app holds the rules;
// this process has no database access and no way around them.
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const NOT_RUNNING = "Tapfleet isn't running on this PC. Ask the user to open the app, then try again.";

/** Written by the app on every start: a new port and a new token. */
function connectionFile(): string {
  if (process.env.TAPFLEET_MCP_FILE) return process.env.TAPFLEET_MCP_FILE;
  const home = homedir();
  const data =
    process.platform === "darwin" ? join(home, "Library/Application Support")
    : process.platform === "win32" ? process.env.APPDATA || join(home, "AppData/Roaming")
    : process.env.XDG_DATA_HOME || join(home, ".local/share");
  return join(data, "app.tapfleet.desktop", "mcp.json");
}

export async function call<T>(name: string, args: object = {}): Promise<T> {
  let connection: { url: string; token: string };
  try {
    // Read every time: the app may have restarted since the last call.
    connection = JSON.parse(await readFile(connectionFile(), "utf8"));
  } catch {
    throw new Error(NOT_RUNNING);
  }
  let res: Response;
  try {
    res = await fetch(`${connection.url}/${name}`, {
      method: "POST",
      headers: { authorization: `Bearer ${connection.token}` },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "TimeoutError") {
      throw new Error("Tapfleet didn't answer in time. Check the current state before trying again.");
    }
    throw new Error(NOT_RUNNING);
  }
  // The app's own errors are plain sentences, written for people.
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as T;
}
