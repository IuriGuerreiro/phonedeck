// What the app returns. Same shapes as app/src/api.ts.
export type Device = { serial: string; name: string | null; model: string | null; state: string };
export type Account = {
  id: number; serial: string; platform: string; username: string; status: "ok" | "needs_attention"; note: string | null;
  lastWarmupAt: string | null; captchas7d: number; errors7d: number;
};
export type Post = {
  id: number; accountId: number; username: string; platform: string; name: string; caption: string; visibility: string;
  bytes: number; status: string; error: string | null; createdAt: string;
};
export type ScheduledPost = {
  postId: number; accountId: number; username: string; platform: string; name: string; caption: string; visibility: string;
  /** Seconds since the Unix epoch. */
  runAt: number;
  approved: boolean; status: string; note: string | null; postStatus: string;
};
export type AccountSnapshot = { accountId: number; capturedAt: string; followers: number; following: number; likes: number | null; posts: number | null };
export type Video = {
  platformVideoId: string; url: string; caption: string; views: number;
  likes: number | null; comments: number | null; shares: number | null; saves: number | null;
};
export type VideoReading = { id: number; accountId: number; capturedAt: string; videos: Video[] };
export type LiveJob = { serial: string; action: string; username: string | null; startedAt: number; progress: string | null };
export type JobRun = { serial: string; action: string; status: string; error: string | null; startedAt: string; finishedAt: string | null };
export type Alert = { kind: string; serial: string; platform: string | null; username: string | null; message: string; createdAt: string; resolvedAt: string | null };
export type Settings = { enabled: boolean; approvePublic: boolean };
export type WorkerStatus = { state: "starting" | "ready" | "failed"; error?: string };
