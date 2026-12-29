import type { VideoMeasurement } from "./video-metrics.ts";
import type { Browser } from "../devices.ts";

export type PostVisibility = "private" | "public";
export type PostContent = { postId: number; filePath: string; caption: string; visibility: PostVisibility };

/** Profile counts. `likes` (total likes) and `posts` exist only where the profile shows them. */
export type AccountStats = { username: string; followers: number; following: number; likes: number | null; posts: number | null };

/** What stopped the automation. A best guess; the user can correct it. */
export type BlockKind = "captcha" | "logged_out" | "account_warning" | "popup" | "unknown";

export type PlatformId = "tiktok" | "instagram" | "facebook";

export type Platform = {
  id: PlatformId;
  /** Shown to people, e.g. "TikTok". */
  label: string;
  package: string;
  /** The app turns with the phone and looks different sideways, so jobs hold the screen upright. */
  upright?: boolean;
  /** Where a post's video sits on the phone, when it isn't the usual folder (see posting.ts). */
  remoteVideo?(postId: number): string;
  /**
   * Go to a swipeable video feed: the main feed, or videos found by searching
   * `keyword` when given. Throws if the app is not in a usable state.
   */
  openFeed(s: Browser, keyword?: string): Promise<void>;
  /** True when a full-screen video is on screen and ready to swipe. */
  isOnFeed(s: Browser): Promise<boolean>;
  /** Follow the creator of the video on screen. False if there's no follow button (already following). */
  follow(s: Browser): Promise<boolean>;
  /** Double-tap likes the current video on this feed. */
  doubleTapLikes: boolean;
  /** Usernames logged in on this phone, current one first. */
  listAccounts(s: Browser): Promise<string[]>;
  readVideos(s: Browser, username: string, stopped: () => boolean): Promise<VideoMeasurement[]>;
  readAccountStats(s: Browser): Promise<AccountStats>;
  /** Make `username` the active account. */
  switchAccount(s: Browser, username: string): Promise<void>;
  /** Visibilities a post can have. Instagram has no "only you" post. */
  visibilities: PostVisibility[];
  /** Copy the video to the phone and fill in the post up to the final button. Doesn't publish. `username` is already active. */
  preparePost(s: Browser, serial: string, content: PostContent, username: string): Promise<{ ready: true }>;
  /**
   * Press the final button once (calling `onPress` just before), then wait until the post
   * shows on `username`'s profile. Needs a preceding preparePost on this phone.
   */
  publishPost(s: Browser, username: string, content: PostContent, onPress: () => void, note: (text: string) => void, serial: string): Promise<{ posted: true }>;
};

/**
 * The app shows something the automation must not click through, such as a
 * verification checkpoint or a login screen. A person has to look at the phone.
 */
export class NeedsAttention extends Error {
  code = "needs_attention" as const;
  seen?: { kind?: BlockKind; clues?: string[]; xml?: string; png?: string };
  /** `seen`: what was on screen when it was noticed, if later steps may have changed it. */
  constructor(message: string, seen?: NeedsAttention["seen"]) {
    super(message);
    this.seen = seen;
  }
}
