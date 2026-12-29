// Platforms the worker can automate. Same list as platforms.rs and worker/src/platforms.
import type { PlatformId, PostVisibility } from "@/api";

export type PlatformInfo = {
  id: PlatformId;
  label: string;
  handles?: boolean;
  package: string;
  visibilities: PostVisibility[];
};

export const PLATFORMS: PlatformInfo[] = [
  { id: "tiktok", label: "TikTok", package: "com.zhiliaoapp.musically", visibilities: ["private", "public"] },
  // Instagram has no "only you" post.
  { id: "instagram", label: "Instagram", package: "com.instagram.android", visibilities: ["public"] },
];

export const platformInfo = (id: string): PlatformInfo | undefined => PLATFORMS.find((p) => p.id === id);
export const platformLabel = (id: string) => platformInfo(id)?.label ?? id;

export function accountName(account: { platform: string; username: string }) {
  return platformInfo(account.platform)?.handles === false ? account.username : "@" + account.username;
}
