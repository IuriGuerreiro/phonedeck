// Every platform the worker can drive. Add one here and it shows up across the app.
import type { Account, PlatformId } from "@/api";

type PlatformInfo = {
  id: PlatformId;
  label: string;
  /** Accounts are called @name there. Facebook profiles go by their full name. */
  handles: boolean;
};

export const PLATFORMS: PlatformInfo[] = [
  { id: "tiktok", label: "TikTok", handles: true },
  { id: "facebook", label: "Facebook", handles: false },
];

const info = (id: PlatformId) => PLATFORMS.find((p) => p.id === id);
export const platformLabel = (id: PlatformId) => info(id)?.label ?? id;
/** "@ana" on TikTok, "Ana Silva" on Facebook. */
export const accountName = (a: Pick<Account, "platform" | "username">) => (info(a.platform)?.handles === false ? a.username : `@${a.username}`);
