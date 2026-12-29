import type { VideoMeasurement } from "./video-metrics.ts";
import type { Browser } from "../devices.ts";
import type { PostContent } from "./posting.ts";

/** What stopped the automation. A best guess; the user can correct it. */
export type BlockKind = "captcha" | "logged_out" | "account_warning" | "popup" | "unknown";

export type PlatformId = "tiktok" | "facebook";

export type Platform = {
  id: PlatformId;
  /** Name shown to people. */
  label: string;
  package: string;
  /** The app turns with the phone and looks different sideways, so jobs hold the screen upright. */
  upright?: boolean;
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
  readAccountStats(s: Browser): Promise<{ username: string; followers: number; following: number; /** Null when the platform has no total. */ likes: number | null }>;
  /** Make `username` the active account. */
  switchAccount(s: Browser, username: string): Promise<void>;
  /** Where a post's video sits on the phone until it is published. */
  remoteVideo(postId: number): string;
  /** Fill in the post on the phone and stop at the final screen. The account is already active. */
  preparePost(s: Browser, serial: string, username: string, content: PostContent): Promise<void>;
  /** Press Publish once, then wait until the video is on the profile. `onPress` runs just before the tap. */
  publishPost(s: Browser, serial: string, username: string, content: PostContent, onPress: () => void, note: (text: string) => void): Promise<void>;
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
