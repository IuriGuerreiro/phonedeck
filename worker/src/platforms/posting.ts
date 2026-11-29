// Posting helpers shared by every platform.
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { promisify } from "node:util";
import type { Browser } from "../devices.ts";

const run = promisify(execFile);

/** Where a draft's video sits on the phone while it is posted. */
export const remoteVideo = (postId: number) => `/sdcard/Download/tapfleet-${postId}.mp4`;
/** Name used before the rename to Tapfleet; a post prepared then may still have its copy there. */
export const oldRemoteVideo = (postId: number) => `/sdcard/Download/phonedeck-${postId}.mp4`;

/**
 * Copy the video to the phone and add it to the gallery. adb streams the file in chunks,
 * so size doesn't matter to memory.
 */
export async function pushVideo(s: Browser, serial: string, file: string, remotePath: string) {
  try {
    await run("adb", ["-s", serial, "push", file, remotePath], { timeout: 10 * 60_000 });
    const { size } = await stat(file);
    const { stdout } = await run("adb", ["-s", serial, "shell", "stat", "-c", "%s", remotePath], { timeout: 10_000 });
    if (Number(stdout.trim()) !== size) throw new Error("the copy on the phone has the wrong size");
  } catch (err) {
    await run("adb", ["-s", serial, "shell", "rm", "-f", remotePath], { timeout: 10_000 }).catch(() => {});
    const why = (err as { stderr?: string }).stderr?.trim() || (err instanceof Error ? err.message : String(err));
    throw new Error(`Could not copy the video to the phone: ${why}`);
  }
  await s.execute("mobile: broadcast", { action: "android.intent.action.MEDIA_SCANNER_SCAN_FILE", uri: `file://${remotePath}` });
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
