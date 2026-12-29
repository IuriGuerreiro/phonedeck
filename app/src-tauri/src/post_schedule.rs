//! Scheduled posts: publishes a saved draft at a set time.
//!
//! A background loop checks every 15s. Posting goes through `posting::post_now`, so the
//! duplicate protection, phone holds, logging and worker checks are the same as a click on
//! "Post now". Each schedule runs at most once and a failed one is never retried.
//!
//! A post that can't start (phone busy, unplugged, on hold, not approved) waits up to
//! 30 minutes past its time, then is marked missed: opening the app in the evening doesn't
//! publish what was planned for the morning.
use std::{collections::HashSet, time::Duration};

use rusqlite::params;
use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::{db::Db, live::Live, scheduler::{Begin, Scheduler}, worker::{Worker, WorkerStatus}};

/// How late a post may still go out (seconds).
const GRACE: i64 = 30 * 60;
const MAX_AHEAD: i64 = 366 * 24 * 60 * 60;
/// Post statuses that `post_now` accepts.
const POSTABLE: [&str; 3] = ["draft", "failed", "ready"];
pub const NEEDS_APPROVAL: &str = "Waiting for approval on the Posting page";

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledPost {
    pub post_id: i64,
    pub account_id: i64,
    pub username: String,
    pub serial: String,
    pub platform: String,
    /// Video file name.
    pub name: String,
    pub caption: String,
    pub visibility: String,
    /// Seconds since the Unix epoch.
    pub run_at: i64,
    pub approved: bool,
    /// scheduled | posting | posted | failed | missed | cancelled
    pub status: String,
    /// Why it is waiting, or why it didn't post.
    pub note: Option<String>,
    /// Status of the post itself. "uncertain" means it may be live although the plan failed.
    pub post_status: String,
}

fn s(e: impl ToString) -> String {
    e.to_string()
}

fn unix_now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

impl Db {
    /// Soonest first.
    pub fn scheduled_posts(&self) -> Result<Vec<ScheduledPost>, String> {
        let conn = self.conn();
        let mut stmt = conn
            .prepare(
                "SELECT s.post_id, a.id, a.username, a.serial, a.platform, p.name, p.caption, p.visibility,
                        s.run_at, s.approved, s.status, s.note, p.status
                 FROM post_schedules s JOIN posts p ON p.id = s.post_id JOIN accounts a ON a.id = p.account_id
                 ORDER BY s.run_at, s.post_id",
            )
            .map_err(s)?;
        let rows = stmt
            .query_map([], |r| {
                Ok(ScheduledPost {
                    post_id: r.get(0)?,
                    account_id: r.get(1)?,
                    username: r.get(2)?,
                    serial: r.get(3)?,
                    platform: r.get(4)?,
                    name: r.get(5)?,
                    caption: r.get(6)?,
                    visibility: r.get(7)?,
                    run_at: r.get(8)?,
                    approved: r.get(9)?,
                    status: r.get(10)?,
                    note: r.get(11)?,
                    post_status: r.get(12)?,
                })
            })
            .map_err(s)?;
        rows.collect::<rusqlite::Result<_>>().map_err(s)
    }

    /// Plans a draft, or moves one already planned. `ask_public`: a public post starts
    /// unapproved, also when it was approved for another time.
    pub fn schedule_post(&self, post_id: i64, run_at: i64, now: i64, ask_public: bool) -> Result<ScheduledPost, String> {
        if run_at <= now {
            return Err("Choose a time in the future".into());
        }
        if run_at > now + MAX_AHEAD {
            return Err("Choose a time within a year".into());
        }
        let post = self.posts()?.into_iter().find(|p| p.id == post_id).ok_or("Post not found")?;
        if !POSTABLE.contains(&post.status.as_str()) {
            return Err(format!("Cannot schedule a post with status {}", post.status));
        }
        let approved = !(ask_public && post.visibility == "public");
        let changed = self
            .conn()
            .execute(
                "INSERT INTO post_schedules (post_id, run_at, approved, status) VALUES (?1, ?2, ?3, 'scheduled')
                 ON CONFLICT (post_id) DO UPDATE SET
                   run_at = excluded.run_at, approved = excluded.approved, status = 'scheduled', note = NULL
                 WHERE post_schedules.status != 'posting'",
                params![post_id, run_at, approved],
            )
            .map_err(s)?;
        if changed == 0 {
            return Err("This post is being published right now".into());
        }
        self.scheduled_posts()?.into_iter().find(|p| p.post_id == post_id).ok_or("Post not found".into())
    }

    /// `run_at` is the time the person saw, so a post moved in the meantime isn't approved unseen.
    pub fn approve_scheduled_post(&self, post_id: i64, run_at: i64, now: i64) -> Result<(), String> {
        let changed = self
            .conn()
            .execute(
                "UPDATE post_schedules SET approved = 1, note = NULL
                 WHERE post_id = ?1 AND run_at = ?2 AND status = 'scheduled' AND run_at + ?3 > ?4",
                params![post_id, run_at, GRACE, now],
            )
            .map_err(s)?;
        if changed == 0 {
            return Err("This plan changed or its time has passed. Check it again.".into());
        }
        Ok(())
    }

    /// The draft itself stays.
    pub fn cancel_scheduled_post(&self, post_id: i64) -> Result<(), String> {
        let changed = self
            .conn()
            .execute("UPDATE post_schedules SET status = 'cancelled', note = NULL WHERE post_id = ?1 AND status = 'scheduled'", [post_id])
            .map_err(s)?;
        if changed == 0 {
            return Err("This post isn't waiting to be published".into());
        }
        Ok(())
    }

    /// Removes a plan that didn't work out from the list. The post itself stays.
    fn dismiss_scheduled_post(&self, post_id: i64) -> Result<(), String> {
        let changed = self
            .conn()
            .execute("DELETE FROM post_schedules WHERE post_id = ?1 AND status IN ('failed', 'missed')", [post_id])
            .map_err(s)?;
        if changed == 0 {
            return Err("Only failed or missed plans can be dismissed".into());
        }
        Ok(())
    }

    /// For a post that was published another way. A plan that is running reports its own result.
    pub fn close_scheduled_post(&self, post_id: i64) -> Result<(), String> {
        self.conn()
            .execute(
                "UPDATE post_schedules SET status = 'cancelled', note = 'Already published, or may be'
                 WHERE post_id = ?1 AND status IN ('scheduled', 'failed', 'missed')",
                [post_id],
            )
            .map_err(s)?;
        Ok(())
    }

    /// One statement, so a cancel, a move or a second loop can't slip in between.
    fn claim_scheduled_post(&self, p: &ScheduledPost) -> Result<bool, String> {
        let changed = self
            .conn()
            .execute(
                "UPDATE post_schedules SET status = 'posting', note = NULL
                 WHERE post_id = ?1 AND run_at = ?2 AND status = 'scheduled' AND approved = 1",
                params![p.post_id, p.run_at],
            )
            .map_err(s)?;
        Ok(changed == 1)
    }

    /// Changes a plan only if it is still the one that was checked.
    fn note_scheduled_post(&self, p: &ScheduledPost, status: &str, note: &str) -> Result<(), String> {
        self.conn()
            .execute(
                "UPDATE post_schedules SET status = ?3, note = ?4 WHERE post_id = ?1 AND run_at = ?2 AND status = 'scheduled'",
                params![p.post_id, p.run_at, status, note],
            )
            .map_err(s)?;
        Ok(())
    }

    fn finish_scheduled_post(&self, post_id: i64, outcome: &Result<(), String>) -> Result<(), String> {
        let (status, note) = match outcome {
            Ok(()) => ("posted", None),
            Err(e) => ("failed", Some(e.as_str())),
        };
        self.conn()
            .execute(
                "UPDATE post_schedules SET status = ?2, note = ?3 WHERE post_id = ?1 AND status = 'posting'",
                params![post_id, status, note],
            )
            .map_err(s)?;
        Ok(())
    }

    /// Why a due post can't go out yet, from the database alone.
    fn post_blocker(&self, p: &ScheduledPost) -> Result<Option<String>, String> {
        if !p.approved {
            return Ok(Some(NEEDS_APPROVAL.into()));
        }
        if let Err(hold) = self.check_hold(&p.serial) {
            return Ok(Some(hold));
        }
        let account = self.accounts(Some(&p.serial)).map_err(s)?.into_iter().find(|a| a.id == p.account_id);
        if account.is_none_or(|a| a.status != "ok") {
            return Ok(Some("The account needs attention".into()));
        }
        let busy = self.posts()?.iter().any(|o| o.serial == p.serial && ["preparing", "publishing"].contains(&o.status.as_str()));
        Ok(busy.then(|| "Another post is being prepared or published on this phone".into()))
    }
}

/// Starts the background loop. Call once, after the database, worker and scheduler are managed.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(15)).await;
            let a = app.clone();
            let ready = tauri::async_runtime::spawn_blocking(move || check_due(&a)).await.unwrap_or_else(|e| Err(s(e)));
            match ready {
                Ok(ready) => {
                    for p in ready {
                        tauri::async_runtime::spawn(run(app.clone(), p));
                    }
                }
                Err(e) => eprintln!("[post schedule] {e}"),
            }
        }
    });
}

/// Claimed posts to publish now. Notes why the others wait, and drops those that are too late.
fn check_due(app: &AppHandle) -> Result<Vec<ScheduledPost>, String> {
    let db = app.state::<Db>();
    let now = unix_now();
    let due: Vec<_> = db.scheduled_posts()?.into_iter().filter(|p| p.status == "scheduled" && p.run_at <= now).collect();
    if due.is_empty() {
        return Ok(vec![]);
    }
    let connected: HashSet<String> =
        crate::adb::list().unwrap_or_default().into_iter().filter(|d| d.state == "device").map(|d| d.serial).collect();
    let phones = Phones {
        connected,
        busy: app.state::<Live>().all().into_iter().map(|j| j.serial).collect(),
        engine_ready: matches!(app.state::<Worker>().status(), WorkerStatus::Ready { .. }),
    };
    Ok(claim_ready(&db, &app.state::<Scheduler>(), &phones, now, due))
}

/// What the phones and the engine are doing at the time of a check.
struct Phones {
    connected: HashSet<String>,
    busy: HashSet<String>,
    engine_ready: bool,
}

/// An error stops only its own post: the ones already claimed must still run.
fn claim_ready(db: &Db, scheduler: &Scheduler, phones: &Phones, now: i64, due: Vec<ScheduledPost>) -> Vec<ScheduledPost> {
    due.into_iter()
        .filter(|p| {
            claim_if_ready(db, scheduler, phones, now, p).unwrap_or_else(|e| {
                eprintln!("[post schedule] post {}: {e}", p.post_id);
                false
            })
        })
        .collect()
}

/// True: claimed, with its phone reserved until `run` ends.
fn claim_if_ready(db: &Db, scheduler: &Scheduler, phones: &Phones, now: i64, p: &ScheduledPost) -> Result<bool, String> {
    // Published, or its result is unknown: posting it again could make a duplicate.
    if ["submitted", "uncertain"].contains(&p.post_status.as_str()) {
        db.close_scheduled_post(p.post_id)?;
        return Ok(false);
    }
    if now >= p.run_at + GRACE {
        let why = p.note.as_deref().unwrap_or("Tapfleet wasn't running");
        db.note_scheduled_post(p, "missed", &format!("Not posted in time. {why}"))?;
        return Ok(false);
    }
    let blocker = if let Some(b) = db.post_blocker(p)? {
        Some(b)
    } else if !phones.engine_ready {
        Some("Automation engine is not ready yet".into())
    } else if !phones.connected.contains(&p.serial) {
        Some("Phone not connected".into())
    // `begin` also keeps scheduled warm-ups off this phone until the post is done.
    } else if phones.busy.contains(&p.serial) || scheduler.begin(run_key(p), &p.serial) != Begin::Go {
        Some("Phone busy with another job".into())
    } else {
        None
    };
    if let Some(why) = blocker {
        db.note_scheduled_post(p, "scheduled", &why)?;
        return Ok(false);
    }
    let claimed = db.claim_scheduled_post(p);
    if !matches!(claimed, Ok(true)) {
        scheduler.end(run_key(p), &p.serial);
    }
    claimed
}

/// Warm-up runs have positive ids, so these can't clash.
fn run_key(p: &ScheduledPost) -> i64 {
    -p.post_id
}

async fn run(app: AppHandle, p: ScheduledPost) {
    let outcome = crate::posting::post_now(app.clone(), p.post_id).await;
    app.state::<Scheduler>().end(run_key(&p), &p.serial);
    if let Err(e) = app.state::<Db>().finish_scheduled_post(p.post_id, &outcome) {
        eprintln!("[post schedule] {e}");
    }
}

/// Plans a post for an assistant.
pub fn schedule(db: &Db, post_id: i64, run_at: i64, ask_public: bool) -> Result<ScheduledPost, String> {
    db.schedule_post(post_id, run_at, unix_now(), ask_public)
}

#[tauri::command(async)]
pub fn list_scheduled_posts(db: State<'_, Db>) -> Result<Vec<ScheduledPost>, String> {
    db.scheduled_posts()
}

#[tauri::command(async)]
pub fn approve_scheduled_post(db: State<'_, Db>, id: i64, run_at: i64) -> Result<(), String> {
    db.approve_scheduled_post(id, run_at, unix_now())
}

#[tauri::command(async)]
pub fn cancel_scheduled_post(db: State<'_, Db>, id: i64) -> Result<(), String> {
    db.cancel_scheduled_post(id)
}

#[tauri::command(async)]
pub fn dismiss_scheduled_post(db: State<'_, Db>, id: i64) -> Result<(), String> {
    db.dismiss_scheduled_post(id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::AccountEvent;

    const NOW: i64 = 1_800_000_000;

    fn db_with(visibility: &str, status: &str) -> Db {
        let db = Db::open(std::path::Path::new(":memory:")).unwrap();
        db.upsert_account("phone", "tiktok", "one", AccountEvent::Seen).unwrap();
        add(&db, visibility, status);
        db
    }
    fn add(db: &Db, visibility: &str, status: &str) {
        db.conn()
            .execute("INSERT INTO posts(account_id, name, caption, visibility, bytes, status) VALUES (1, 'a.mp4', 'Hi', ?1, 12, ?2)", [visibility, status])
            .unwrap();
    }
    fn only(db: &Db) -> ScheduledPost {
        db.scheduled_posts().unwrap().remove(0)
    }

    #[test]
    fn public_posts_wait_for_approval_and_lose_it_when_moved() {
        let db = db_with("public", "draft");
        assert!(!db.schedule_post(1, NOW + 60, NOW, true).unwrap().approved);
        assert_eq!(db.post_blocker(&only(&db)).unwrap().unwrap(), NEEDS_APPROVAL);
        assert!(!db.claim_scheduled_post(&only(&db)).unwrap());
        // Approving a time that was changed meanwhile does nothing.
        assert!(db.approve_scheduled_post(1, NOW + 61, NOW).is_err());
        db.approve_scheduled_post(1, NOW + 60, NOW).unwrap();
        assert_eq!(db.post_blocker(&only(&db)).unwrap(), None);
        assert!(!db.schedule_post(1, NOW + 120, NOW, true).unwrap().approved);
        // Too late to approve.
        assert!(db.approve_scheduled_post(1, NOW + 120, NOW + 120 + GRACE).is_err());
        // Private posts, and public ones when approval is switched off, are ready at once.
        assert!(db.schedule_post(1, NOW + 60, NOW, false).unwrap().approved);
        assert!(db_with("private", "draft").schedule_post(1, NOW + 60, NOW, true).unwrap().approved);
    }

    #[test]
    fn runs_once_and_cannot_change_while_posting() {
        let db = db_with("private", "draft");
        let p = db.schedule_post(1, NOW + 60, NOW, true).unwrap();
        assert!(db.claim_scheduled_post(&p).unwrap());
        assert!(!db.claim_scheduled_post(&p).unwrap());
        assert!(db.cancel_scheduled_post(1).is_err());
        assert!(db.schedule_post(1, NOW + 120, NOW, true).is_err());
        db.finish_scheduled_post(1, &Err("Not posted: x".into())).unwrap();
        assert_eq!((only(&db).status.as_str(), only(&db).note.as_deref()), ("failed", Some("Not posted: x")));
        assert!(!db.claim_scheduled_post(&p).unwrap());
    }

    #[test]
    fn a_plan_cancelled_or_moved_after_the_check_does_not_run() {
        let db = db_with("private", "draft");
        let seen = db.schedule_post(1, NOW + 60, NOW, true).unwrap();
        db.schedule_post(1, NOW + 600, NOW, true).unwrap();
        assert!(!db.claim_scheduled_post(&seen).unwrap());
        let seen = only(&db);
        db.cancel_scheduled_post(1).unwrap();
        assert!(!db.claim_scheduled_post(&seen).unwrap());
        assert_eq!(db.posts().unwrap()[0].status, "draft");
    }

    #[test]
    fn refuses_bad_times_and_posts_that_may_already_be_out() {
        let db = db_with("private", "draft");
        assert!(db.schedule_post(1, NOW, NOW, true).is_err());
        assert!(db.schedule_post(1, NOW + MAX_AHEAD + 1, NOW, true).is_err());
        assert!(db.schedule_post(9, NOW + 60, NOW, true).is_err());
        for status in ["uploading", "publishing", "submitted", "uncertain"] {
            assert!(db_with("private", status).schedule_post(1, NOW + 60, NOW, true).is_err(), "{status}");
        }
    }

    #[test]
    fn waits_for_holds_accounts_and_other_posts() {
        let db = db_with("private", "draft");
        let p = db.schedule_post(1, NOW + 60, NOW, true).unwrap();
        add(&db, "private", "publishing");
        assert!(db.post_blocker(&p).unwrap().unwrap().contains("Another post"));
        db.upsert_account("phone", "tiktok", "one", AccountEvent::NeedsAttention("login")).unwrap();
        assert!(db.post_blocker(&p).unwrap().unwrap().contains("needs attention"));
        db.add_alert(&serde_json::json!({ "serial": "phone", "kind": "captcha" })).unwrap();
        assert!(db.post_blocker(&p).unwrap().unwrap().starts_with(crate::alerts::HOLD));
    }

    fn phones() -> Phones {
        Phones { connected: ["phone".to_string()].into(), busy: HashSet::new(), engine_ready: true }
    }
    fn check(db: &Db, scheduler: &Scheduler, phones: &Phones, now: i64) -> usize {
        claim_ready(db, scheduler, phones, now, db.scheduled_posts().unwrap()).len()
    }

    #[test]
    fn waits_until_everything_is_ready_and_reserves_the_phone() {
        let db = db_with("private", "draft");
        let scheduler = Scheduler::default();
        let at = db.schedule_post(1, NOW + 60, NOW, true).unwrap().run_at;
        let waits = |p: Phones, why: &str| {
            assert_eq!(check(&db, &scheduler, &p, at), 0);
            assert_eq!((only(&db).status.as_str(), only(&db).note.as_deref()), ("scheduled", Some(why)));
        };
        waits(Phones { engine_ready: false, ..phones() }, "Automation engine is not ready yet");
        waits(Phones { connected: HashSet::new(), ..phones() }, "Phone not connected");
        waits(Phones { busy: ["phone".to_string()].into(), ..phones() }, "Phone busy with another job");
        assert_eq!(scheduler.begin(5, "phone"), Begin::Go);
        waits(phones(), "Phone busy with another job");
        scheduler.end(5, "phone");
        assert_eq!(check(&db, &scheduler, &phones(), at), 1);
        assert_eq!(only(&db).status, "posting");
        assert_eq!(scheduler.begin(5, "phone"), Begin::Busy);
    }

    #[test]
    fn drops_late_and_already_published_posts() {
        let scheduler = Scheduler::default();
        let db = db_with("private", "draft");
        let at = db.schedule_post(1, NOW + 60, NOW, true).unwrap().run_at;
        assert_eq!(check(&db, &scheduler, &phones(), at + GRACE), 0);
        assert_eq!(only(&db).status, "missed");
        for status in ["submitted", "uncertain"] {
            let db = db_with("private", "draft");
            db.schedule_post(1, NOW + 60, NOW, true).unwrap();
            db.conn().execute("UPDATE posts SET status = ?1", [status]).unwrap();
            assert_eq!(check(&db, &scheduler, &phones(), at), 0);
            assert_eq!(only(&db).status, "cancelled");
        }
        assert_eq!(scheduler.begin(5, "phone"), Begin::Go);
    }

    #[test]
    fn an_error_on_one_post_does_not_strand_the_others() {
        let db = db_with("private", "draft");
        db.upsert_account("other", "tiktok", "two", AccountEvent::Seen).unwrap();
        db.conn().execute("INSERT INTO posts(account_id, name, caption, visibility, bytes, status) VALUES (2, 'b.mp4', 'Hi', 'private', 12, 'draft')", []).unwrap();
        db.schedule_post(1, NOW + 60, NOW, true).unwrap();
        db.schedule_post(2, NOW + 61, NOW, true).unwrap();
        db.conn()
            .execute_batch("CREATE TRIGGER broken BEFORE UPDATE ON post_schedules WHEN OLD.post_id = 2 BEGIN SELECT RAISE(ABORT, 'disk'); END")
            .unwrap();
        let scheduler = Scheduler::default();
        let both = Phones { connected: ["phone".to_string(), "other".to_string()].into(), ..phones() };
        let ready = claim_ready(&db, &scheduler, &both, NOW + 90, db.scheduled_posts().unwrap());
        assert_eq!(ready.iter().map(|p| p.post_id).collect::<Vec<_>>(), [1]);
        assert_eq!(scheduler.begin(5, "other"), Begin::Go);
    }

    #[test]
    fn dismisses_only_plans_that_did_not_work_out() {
        let db = db_with("private", "draft");
        let p = db.schedule_post(1, NOW + 60, NOW, true).unwrap();
        assert!(db.dismiss_scheduled_post(1).is_err());
        db.claim_scheduled_post(&p).unwrap();
        assert!(db.dismiss_scheduled_post(1).is_err());
        db.finish_scheduled_post(1, &Err("Job timed out".into())).unwrap();
        db.dismiss_scheduled_post(1).unwrap();
        assert!(db.scheduled_posts().unwrap().is_empty());
        assert_eq!(db.posts().unwrap().len(), 1);
    }

    #[test]
    fn restart_never_reruns_a_post_that_was_going_out() {
        let path = std::env::temp_dir().join(format!("tapfleet-post-schedule-{}-{:?}.db", std::process::id(), std::thread::current().id()));
        let _ = std::fs::remove_file(&path);
        let db = Db::open(&path).unwrap();
        db.upsert_account("phone", "tiktok", "one", AccountEvent::Seen).unwrap();
        add(&db, "private", "draft");
        add(&db, "private", "draft");
        let p = db.schedule_post(1, NOW + 60, NOW, true).unwrap();
        db.schedule_post(2, NOW + 90, NOW, true).unwrap();
        db.claim_scheduled_post(&p).unwrap();
        drop(db);
        let db = Db::open(&path).unwrap();
        let all = db.scheduled_posts().unwrap();
        assert_eq!((all[0].status.as_str(), all[1].status.as_str()), ("failed", "scheduled"));
        drop(db);
        std::fs::remove_file(path).unwrap();
    }
}
