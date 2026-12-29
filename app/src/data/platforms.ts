// Every platform the worker can drive. Add one here and it shows up across the app.
import type { Account, PlatformId } from "@/api";

type PlatformInfo = {
  id: PlatformId;
  label: string;
  /** Accounts are called @name there. Facebook profiles go by their full name. */
  handles: boolean;
  /** Videos can be posted from the app. */
  posting: boolean;
};

export const PLATFORMS: PlatformInfo[] = [
  { id: "tiktok", label: "TikTok", handles: true, posting: true },
  { id: "facebook", label: "Facebook", handles: false, posting: false },
];

const info = (id: PlatformId) => PLATFORMS.find((p) => p.id === id);
export const platformLabel = (id: PlatformId) => info(id)?.label ?? id;
export const canPost = (a: Pick<Account, "platform">) => info(a.platform)?.posting ?? false;
/** "@ana" on TikTok, "Ana Silva" on Facebook. */
export const accountName = (a: Pick<Account, "platform" | "username">) => (info(a.platform)?.handles === false ? a.username : `@${a.username}`);
