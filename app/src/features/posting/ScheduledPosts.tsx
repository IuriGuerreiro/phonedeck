// Posts planned for later (src-tauri/src/post_schedule.rs). Public ones planned by an
// assistant wait here until someone approves them.
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { api, type ScheduledPost } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { accountName, platformLabel } from "@/data/platforms";

const LABELS: Record<ScheduledPost["status"], string> = {
  scheduled: "Scheduled", posting: "Posting", posted: "Posted", failed: "Not posted", missed: "Missed", cancelled: "Cancelled",
};

export function ScheduledPosts() {
  const [posts, setPosts] = useState<ScheduledPost[]>([]);
  const load = useCallback(() => api.listScheduledPosts().then(setPosts, () => {}), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  async function act(run: Promise<void>, done: string) {
    try {
      await run;
      toast.success(done);
    } catch (e) {
      toast.error(String(e));
    }
    load();
  }

  // Posted and cancelled ones are already clear from "Your posts".
  const shown = posts.filter((p) => p.status !== "posted" && p.status !== "cancelled");
  if (!shown.length) return null;
  return (
    <Card>
      <CardHeader><CardTitle>Scheduled posts</CardTitle></CardHeader>
      <CardContent className="flex flex-col divide-y">
        {shown.map((p) => {
          const waiting = p.status === "scheduled";
          const ask = waiting && !p.approved;
          const over = p.status === "failed" || p.status === "missed";
          const unclear = p.status === "failed" && p.postStatus === "uncertain";
          return (
            <div key={p.postId} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{new Date(p.runAt * 1000).toLocaleString()}</span>
                <span>{accountName(p)}</span>
                <span className="text-xs text-muted-foreground">
                  {platformLabel(p.platform)} · {p.visibility === "private" ? "Only you" : "Everyone"} · {p.name}
                </span>
                <Badge variant={ask || over ? "destructive" : "secondary"}>
                  {ask ? "Needs your approval" : unclear ? "Check the app" : LABELS[p.status]}
                </Badge>
              </div>
              <p className="whitespace-pre-wrap text-sm">{p.caption}</p>
              {p.note && !ask && <p className="text-xs text-muted-foreground">{p.note}</p>}
              {waiting && (
                <div className="flex gap-2">
                  {ask && (
                    <Button size="sm" onClick={() => act(api.approveScheduledPost(p.postId, p.runAt), "Approved. It will be posted at that time.")}>
                      Approve
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => act(api.cancelScheduledPost(p.postId), "Cancelled. The draft is still saved.")}>
                    Cancel
                  </Button>
                </div>
              )}
              {over && (
                <Button size="sm" variant="outline" className="self-start" onClick={() => act(api.dismissScheduledPost(p.postId), "Dismissed. The post is still under Your posts.")}>
                  Dismiss
                </Button>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
