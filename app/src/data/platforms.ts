// Platforms the worker can automate. Same list as platforms.rs and worker/src/platforms.
import type { PlatformId, PostVisibility } from "@/api";

export type PlatformInfo = {
  id: PlatformId;
  label: string;
  /** Accounts are called @name there. Facebook profiles go by their full name. */
  handles: boolean;
  package: string;
  visibilities: PostVisibility[];
};

export const PLATFORMS: PlatformInfo[] = [
  { id: "tiktok", label: "TikTok", package: "com.zhiliaoapp.musically", visibilities: ["private", "public"], handles: true },
  // Instagram has no "only you" post.
  { id: "instagram", label: "Instagram", package: "com.instagram.android", visibilities: ["public"], handles: true },
  { id: "facebook", label: "Facebook", package: "com.facebook.katana", visibilities: ["private", "public"], handles: false },
];

export const platformInfo = (id: string): PlatformInfo | undefined => PLATFORMS.find((p) => p.id === id);
export const platformLabel = (id: string) => platformInfo(id)?.label ?? id;
/** "@ana" on TikTok and Instagram, "Ana Silva" on Facebook. Records without a platform are older than both: TikTok's. */
export const accountName = (a: { platform?: string | null; username: string }) => (platformInfo(a.platform ?? "tiktok")?.handles === false ? a.username : `@${a.username}`);
