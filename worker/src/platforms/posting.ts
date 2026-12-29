// Phone steps every platform shares, mostly for posting.
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { promisify } from "node:util";

export type PostContent = { postId: number; filePath: string; caption: string; visibility: "private" | "public" };

const run = promisify(execFile);
export const adbShell = async (serial: string, ...args: string[]) =>
  (await run("adb", ["-s", serial, "shell", ...args], { timeout: 10_000 })).stdout.trim();

/** adb streams the file in chunks, so size doesn't matter to memory. */
export async function pushVideo(serial: string, file: string, remotePath: string) {
  try {
    await run("adb", ["-s", serial, "push", file, remotePath], { timeout: 10 * 60_000 });
    const { size } = await stat(file);
    if (Number(await adbShell(serial, "stat", "-c", "%s", remotePath)) !== size) throw new Error("the copy on the phone has the wrong size");
  } catch (err) {
    await adbShell(serial, "rm", "-f", remotePath).catch(() => {});
    const why = (err as { stderr?: string }).stderr?.trim() || (err instanceof Error ? err.message : String(err));
    throw new Error(`Could not copy the video to the phone: ${why}`);
  }
}

/** 4 minutes plus one per 25 MB: 24 minutes for the largest video. */
export const confirmMs = (bytes: number) => 4 * 60_000 + Math.ceil(bytes / (25 * 1024 * 1024)) * 60_000;

/** Captions on a video can be cut short ("…more"), so a long one only has to start the same. */
export function sameCaption(shown: string, wanted: string): boolean {
  const clean = (t: string) => t.replace(/\s+/g, " ").trim();
  const [a, b] = [clean(shown), clean(wanted)];
  if (!a) return false;
  if (a === b) return true;
  const cut = a.replace(/\s*(…|\.{3})\s*(more|mais|más|ver mais)?$/i, "");
  return cut !== a && cut.length >= 20 && b.startsWith(cut);
}

/** Run `fn` with the phone's screen locked upright, then put its rotation settings back. */
export async function upright<T>(serial: string, fn: () => Promise<T>): Promise<T> {
  const auto = await adbShell(serial, "settings", "get", "system", "accelerometer_rotation");
  const was = await adbShell(serial, "settings", "get", "system", "user_rotation");
  try {
    await adbShell(serial, "settings", "put", "system", "accelerometer_rotation", "0");
    await adbShell(serial, "settings", "put", "system", "user_rotation", "0");
    return await fn();
  } finally {
    for (const [key, value] of [["user_rotation", was], ["accelerometer_rotation", auto]]) {
      const undo = /^\d$/.test(value) ? ["put", "system", key, value] : ["delete", "system", key];
      await adbShell(serial, "settings", ...undo).catch((err) => process.stderr.write(`Could not restore ${key} on ${serial}: ${err}\n`));
    }
  }
}
