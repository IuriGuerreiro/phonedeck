// Posting steps every platform shares.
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
