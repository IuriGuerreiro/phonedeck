import { useEffect, useState, useRef } from "react";
import { api, type Post, type PostStatus, type PostVisibility } from "@/api";
import { useFleet } from "@/data/Fleet";
import { isReady } from "@/data/devices";
import { destinationsFor } from "./destinations";
import { Film, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { accountName, platformLabel } from "@/data/platforms";
import { ScheduledPosts } from "./ScheduledPosts";

const LABELS: Record<PostStatus, string> = {
  uploading: "Uploading video",
  draft: "Draft",
  preparing: "Preparing on phone",
  ready: "Ready to publish",
  publishing: "Posting",
  submitted: "Posted",
  failed: "Not posted",
  uncertain: "Check the app",
};

/** Same as MAX_BYTES and MAX_CHUNK in posting.rs. A chunk travels as JSON, which must stay under the web server's 2 MB. */
const MAX_MB = 500;
const CHUNK = 384 * 1024;

export default function PostingPage() {
  const {
    accounts,
    devices,
    phoneName,
    holdFor,
    jobs,
    loading,
    checking,
    error: fleetError,
    reserved,
    report,
    run,
    revision,
  } = useFleet();
  const fileInput = useRef<HTMLInputElement>(null);
  const unavailable = (serial: string) =>
    !!fleetError ||
    checking ||
    reserved(serial) ||
    !!holdFor(serial) ||
    !!jobs[serial] ||
    !isReady(devices.find((d) => d.serial === serial));
  const [posts, setPosts] = useState<Post[]>([]);
  const [selected, select] = useState<string[]>([]);
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [visibility, setVisibility] = useState<PostVisibility>("private");
  const destinations = destinationsFor(accounts, phoneName, visibility);
  const chosen = destinations.filter((d) => selected.includes(d.key));
  const adjustable = [...new Set(chosen.filter((d) => d.adjustable).map((d) => d.platform))];
  const publicOnly = [
    ...new Set(chosen.filter((d) => !d.adjustable && d.visibility === "public").map((d) => d.platform)),
  ];
  const blocked = (d: (typeof destinations)[number]) => unavailable(d.serial) || d.account.status !== "ok";
  const [busy, setBusy] = useState(false);

  const [error, setError] = useState<string | null>(null);
  async function load() {
    setPosts(await api.listPosts());
  }
  useEffect(() => {
    load().catch((e: unknown) => setError(String(e)));
    // Assistants and scheduled posts change this list without a click here.
    const timer = setInterval(() => void load().catch(() => {}), 5000);
    return () => clearInterval(timer);
  }, [revision]);
  const valid =
    file &&
    chosen.length > 0 &&
    chosen.length === selected.length &&
    chosen.every((d) => (custom[d.key] ?? caption).trim());
  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  function action(post: Post, fn: () => Promise<unknown>, success: string) {
    return run([
      {
        label: "Posting · " + accountName(post) + " · " + platformLabel(post.platform),
        serial: post.serial,
        content: true,
        run: async () => {
          await fn();
          return success;
        },
      },
    ]);
  }
  async function saveDraft(postNow: boolean) {
    if (!valid || !file) return;
    if (!file.name.toLowerCase().endsWith(".mp4") || !file.size || file.size > MAX_MB * 1024 * 1024) {
      setError("Choose an MP4 video up to 500 MB.");
      return;
    }
    const video = file;
    setError(null);
    setBusy(true);
    const remaining = new Set(selected);
    let source: number | undefined;
    try {
      await run(
        chosen.map((d) => ({
          label: (postNow ? "Post · " : "Save draft · ") + d.label,
          serial: d.serial,
          content: true,
          run: async () => {
            const description = (custom[d.key] ?? caption).trim();
            const id = await api.createPost({
              accountId: d.account.id,
              name: video.name,
              caption: description,
              visibility: d.visibility,
              bytes: video.size,
            });
            try {
              if (source === undefined || !(await api.reusePostVideo(source, id))) {
                for (let offset = 0; offset < video.size; offset += CHUNK) {
                  const chunk = new Uint8Array(await video.slice(offset, offset + CHUNK).arrayBuffer());
                  report(d.serial, "Saving " + d.label + " · " + Math.round((offset / video.size) * 100) + "%");
                  await api.uploadPostChunk(id, offset, Array.from(chunk));
                }
                await api.finishPostUpload(id);
                source = id;
              }
            } catch (e) {
              const partial = await api.listPosts().catch(() => []);
              if (partial.some((p) => p.id === id && p.status === "uploading"))
                await api.deletePost(id).catch(() => {});
              throw e;
            }
            remaining.delete(d.key);
            if (!postNow) return "Draft saved";
            report(d.serial, "Posting · " + d.label);
            await api.postNow(id);
            return "Posted";
          },
        })),
      );
      select([...remaining]);
      if (!remaining.size) {
        setVisibility("private");
        setCaption("");

        setCustom({});
        setFile(null);
        if (fileInput.current) fileInput.current.value = "";
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1>Posting</h1>
        <p className="mt-1 text-sm text-muted-foreground">Choose one video and share it across accounts.</p>
      </header>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>New post</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <fieldset disabled={busy} className="min-w-0 space-y-2 text-sm">
              <legend className="mb-1 font-medium">Destinations · {chosen.length} selected</legend>
              {!destinations.length && !loading && (
                <a href="#accounts/sync" className="text-primary">
                  Sync accounts from your phones →
                </a>
              )}
              <div className="max-h-52 divide-y overflow-auto rounded-lg border">
                {destinations.map((d) => (
                  <label key={d.key} className="flex cursor-pointer items-center gap-2 p-2.5 has-checked:bg-primary/5">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      checked={selected.includes(d.key)}
                      onChange={(e) =>
                        select(e.target.checked ? [...selected, d.key] : selected.filter((k) => k !== d.key))
                      }
                    />
                    <span className="min-w-0 flex-1 break-words">{d.label}</span>
                    <span className="text-xs text-muted-foreground">
                      {blocked(d)
                        ? holdFor(d.serial)
                          ? "On hold"
                          : reserved(d.serial) || jobs[d.serial]
                            ? "Busy"
                            : "Unavailable"
                        : d.visibility === "private"
                          ? "Only you"
                          : "Everyone"}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex flex-col gap-1 text-sm">
              Video{" "}
              <Input
                ref={fileInput}
                disabled={busy}
                type="file"
                accept="video/mp4,.mp4"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                }}
              />
              <span className="text-xs text-muted-foreground">MP4, up to {MAX_MB} MB</span>
            </label>
            {preview && (
              <video className="max-h-72 max-w-full self-start rounded-lg" src={preview} controls preload="metadata" />
            )}
            <label className="flex flex-col gap-1 text-sm">
              <span className="flex justify-between">
                Shared description<small className="text-muted-foreground">{caption.length}/2200</small>
              </span>
              <textarea
                disabled={busy}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                maxLength={2200}
                rows={3}
                className="rounded-lg border bg-transparent p-2 text-sm"
                placeholder="Write once for all selected accounts…"
              />
            </label>
            {chosen.map((d) => (
              <div key={d.key} className="grid gap-1 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={custom[d.key] !== undefined}
                    onChange={(e) => {
                      const next = { ...custom };
                      if (e.target.checked) next[d.key] = caption;
                      else delete next[d.key];
                      setCustom(next);
                    }}
                  />
                  Customize for {d.label}
                </label>
                {custom[d.key] !== undefined && (
                  <textarea
                    aria-label={"Description for " + d.label}
                    disabled={busy}
                    value={custom[d.key]}
                    onChange={(e) => setCustom({ ...custom, [d.key]: e.target.value })}
                    maxLength={2200}
                    rows={3}
                    className="w-full rounded-lg border bg-transparent p-2"
                  />
                )}
              </div>
            ))}
            {adjustable.length > 0 && (
              <label className="grid gap-1 text-sm">
                Audience for {adjustable.join(", ")}
                <select
                  className="rounded-lg border bg-card p-2"
                  disabled={busy}
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as PostVisibility)}
                >
                  <option value="private">Only you</option>
                  <option value="public">Everyone</option>
                </select>
              </label>
            )}
            {publicOnly.length > 0 && (
              <p className="text-sm text-warning">Public posts only · {publicOnly.join(", ")}</p>
            )}
            {chosen.some(blocked) && (
              <p className="text-sm text-warning">Check unavailable phones or deselect them to publish now.</p>
            )}
            {selected.length !== chosen.length && (
              <button disabled={busy} onClick={() => select(chosen.map((d) => d.key))}>
                Remove missing destinations
              </button>
            )}
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !valid || chosen.some(blocked)} onClick={() => saveDraft(true)}>
                Post now
                {chosen.length ? " · " + chosen.length + " " + (chosen.length === 1 ? "account" : "accounts") : ""}
              </Button>

              <Button
                variant="outline"
                disabled={busy || !valid || chosen.some((d) => reserved(d.serial))}
                onClick={() => saveDraft(false)}
              >
                Save {chosen.length > 1 ? "drafts" : "draft"}
              </Button>
            </div>
          </CardContent>
        </Card>
        <section className="min-w-0 space-y-3">
          <ScheduledPosts />
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Your posts ({posts.length})</h2>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => load().catch((e) => setError(String(e)))}>
              <RefreshCw />
              Refresh
            </Button>
          </div>
          {!posts.length && (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
              <Film className="size-7" />
              Your drafts and published videos will appear here.
            </div>
          )}
          {posts.map((post) => (
            <Card key={post.id}>
              <CardContent className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{accountName(post)}</span>
                  <span className="text-xs text-muted-foreground">{platformLabel(post.platform)}</span>
                  <Badge
                    variant={
                      post.status === "failed"
                        ? "destructive"
                        : post.status === "uncertain"
                          ? "attention"
                          : post.status === "submitted" || post.status === "ready"
                            ? "ready"
                            : post.status === "draft"
                              ? "offline"
                              : "running"
                    }
                  >
                    {LABELS[post.status]}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {post.visibility === "private" ? "Only you" : "Everyone"}
                  </span>
                </div>
                <div className="flex gap-1" aria-hidden="true">
                  {[0, 1, 2].map((n) => (
                    <span
                      key={n}
                      className={
                        "h-1 flex-1 rounded-full " +
                        (n <= (post.status === "submitted" ? 2 : ["ready", "publishing"].includes(post.status) ? 1 : 0)
                          ? "bg-primary"
                          : "bg-muted")
                      }
                    />
                  ))}
                </div>
                <p className="whitespace-pre-wrap break-words text-sm">{post.caption}</p>
                <p className="text-xs text-muted-foreground">
                  {phoneName(post.serial)} · {post.name} · {(post.bytes / 1024 / 1024).toFixed(1)} MB ·{" "}
                  {new Date(post.createdAt).toLocaleString()}
                </p>
                {["ready", "draft", "failed"].includes(post.status) && unavailable(post.serial) && (
                  <a className="text-xs text-warning" href={"#devices/" + encodeURIComponent(post.serial)}>
                    Check {phoneName(post.serial)} before publishing →
                  </a>
                )}
                {post.error && <p className="text-sm text-destructive">{post.error}</p>}
                {post.status === "ready" && (
                  <p className="text-sm text-muted-foreground">
                    Review the video on the phone. Publish submits it to {platformLabel(post.platform)} with the caption
                    and visibility shown here.
                  </p>
                )}
                {post.status === "uncertain" && (
                  <p className="text-sm text-muted-foreground">
                    Check this account on {platformLabel(post.platform)} to see whether the video was posted. This draft
                    will not be retried automatically.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {["draft", "failed"].includes(post.status) && (
                    <Button
                      size="sm"
                      disabled={unavailable(post.serial)}
                      onClick={() => action(post, () => api.postNow(post.id), "Posted. The video is on the profile.")}
                    >
                      Post now · {post.visibility === "private" ? "Only you" : "Everyone"}
                    </Button>
                  )}
                  {["draft", "failed", "ready"].includes(post.status) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={unavailable(post.serial)}
                      onClick={() =>
                        action(
                          post,
                          () => api.preparePost(post.id),
                          "Video prepared. Review it on the phone, then choose Publish.",
                        )
                      }
                    >
                      {post.status === "ready" ? "Prepare again" : "Prepare on phone"}
                    </Button>
                  )}
                  {post.status === "ready" && (
                    <Button
                      size="sm"
                      disabled={unavailable(post.serial)}
                      onClick={() =>
                        action(post, () => api.publishPost(post.id), "Posted. The video is on the profile.")
                      }
                    >
                      Publish · {post.visibility === "private" ? "Only you" : "Everyone"}
                    </Button>
                  )}
                  {["draft", "uploading", "failed", "ready"].includes(post.status) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={reserved(post.serial)}
                      onClick={() => {
                        if (confirm("Delete this draft?"))
                          void action(post, () => api.deletePost(post.id), "Draft deleted");
                      }}
                    >
                      Delete
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </section>
      </div>
    </div>
  );
}
