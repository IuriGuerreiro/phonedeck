use std::{fs::{self, OpenOptions}, io::{Read, Seek, Write}, path::{Path, PathBuf}, sync::Mutex};
use rusqlite::params;
use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use crate::db::Db;

const MAX_BYTES: i64 = 500 * 1024 * 1024;
const MAX_CHUNK: usize = 384 * 1024;
pub struct Media { dir: PathBuf, writes: Mutex<()> }
impl Media {
    pub fn new(dir: PathBuf) -> Result<Self, std::io::Error> {
        fs::create_dir_all(&dir)?;
        Ok(Self { dir, writes: Mutex::new(()) })
    }
    fn path(&self, id: i64) -> PathBuf { self.dir.join(format!("{id}.mp4")) }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Post {
    pub id: i64,
    pub account_id: i64,
    pub username: String,
    pub serial: String,
    pub platform: String,
    pub name: String,
    pub caption: String,
    pub visibility: String,
    pub bytes: i64,
    pub status: String,
    pub error: Option<String>,
    pub created_at: String,
}
impl Db {
    fn post_status(&self, id: i64, status: &str, error: Option<&str>) -> Result<(), String> {
        self.conn().execute("UPDATE posts SET status = ?2, error = ?3 WHERE id = ?1", params![id, status, error]).map_err(|e| e.to_string())?;
        // It is out, or may be: a plan for the same post has nothing left to do.
        if ["submitted", "uncertain"].contains(&status) { self.close_scheduled_post(id)?; }
        Ok(())
    }
    fn claim_post(&self, id: i64, before: &[&str], after: &str) -> Result<(), String> {
        let conn = self.conn();
        let status: String = conn.query_row("SELECT status FROM posts WHERE id = ?1", [id], |r| r.get(0)).map_err(|e| e.to_string())?;
        if !before.contains(&status.as_str()) { return Err(format!("Cannot {after} a post with status {status}")); }
        let occupied: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM posts p JOIN accounts a ON a.id = p.account_id WHERE a.serial = (SELECT a2.serial FROM posts p2 JOIN accounts a2 ON a2.id = p2.account_id WHERE p2.id = ?1) AND p.status IN ('preparing', 'publishing'))", [id], |r| r.get(0)).map_err(|e| e.to_string())?;
        if occupied { return Err("Another post is being prepared or published on this phone".into()); }
        if after == "preparing" {
            conn.execute("UPDATE posts SET status = 'draft' WHERE id != ?1 AND status = 'ready' AND account_id IN (SELECT a.id FROM accounts a WHERE a.serial = (SELECT a2.serial FROM posts p2 JOIN accounts a2 ON a2.id = p2.account_id WHERE p2.id = ?1))", [id]).map_err(|e| e.to_string())?;
        }
        conn.execute("UPDATE posts SET status = ?2, error = NULL WHERE id = ?1", params![id, after]).map_err(|e| e.to_string())?;
        Ok(())
    }
    pub fn posts(&self) -> Result<Vec<Post>, String> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT p.id, p.account_id, a.username, a.serial, a.platform, p.name, p.caption, p.visibility, p.bytes, p.status, p.error, p.created_at FROM posts p JOIN accounts a ON a.id = p.account_id ORDER BY p.id DESC").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| Ok(Post { id: r.get(0)?, account_id: r.get(1)?, username: r.get(2)?, serial: r.get(3)?, platform: r.get(4)?, name: r.get(5)?, caption: r.get(6)?, visibility: r.get(7)?, bytes: r.get(8)?, status: r.get(9)?, error: r.get(10)?, created_at: r.get(11)? })).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }
    fn post(&self, id: i64) -> Result<Post, String> { self.posts()?.into_iter().find(|p| p.id == id).ok_or("Post not found".into()) }
}

#[tauri::command(async)]
pub fn list_posts(db: State<'_, Db>) -> Result<Vec<Post>, String> { db.posts() }

#[tauri::command(async)]
pub fn create_post(db: State<'_, Db>, account_id: i64, name: String, caption: String, visibility: String, bytes: i64) -> Result<i64, String> {
    create_draft(&db, account_id, name, caption, visibility, bytes)
}

fn is_mp4_name(name: &str) -> bool { name.to_lowercase().ends_with(".mp4") && name.len() <= 255 }

/// Only the first bytes: videos can be large.
fn has_mp4_header(file: &mut fs::File) -> bool {
    let mut head = [0u8; 8];
    file.read_exact(&mut head).is_ok() && &head[4..] == b"ftyp"
}

fn create_draft(db: &Db, account_id: i64, name: String, caption: String, visibility: String, bytes: i64) -> Result<i64, String> {
    if bytes <= 0 || bytes > MAX_BYTES { return Err("Choose an MP4 video up to 500 MB".into()); }
    if !is_mp4_name(&name) { return Err("Choose an MP4 video".into()); }
    if caption.trim().is_empty() || caption.chars().count() > 2200 { return Err("Enter a caption up to 2200 characters".into()); }
    if visibility != "private" && visibility != "public" { return Err("Choose Only you or Everyone".into()); }
    let conn = db.conn();
    let platform: String = conn.query_row("SELECT platform FROM accounts WHERE id = ?1", [account_id], |r| r.get(0)).map_err(|e| e.to_string())?;
    if !crate::platforms::is_supported(&platform) { return Err(format!("Posting doesn't support {platform} accounts")); }
    if !crate::platforms::visibilities(&platform).contains(&visibility.as_str()) {
        return Err(format!("{} posts can't use this visibility. Choose Everyone.", crate::platforms::label(&platform)));
    }
    conn.execute("INSERT INTO posts(account_id, name, caption, visibility, bytes, status) VALUES (?1, ?2, ?3, ?4, ?5, 'uploading')", params![account_id, name, caption.trim(), visibility, bytes]).map_err(|e| e.to_string())?;
    Ok(conn.last_insert_rowid())
}

#[tauri::command(async)]
pub fn upload_post_chunk(db: State<'_, Db>, media: State<'_, Media>, id: i64, offset: u64, data: Vec<u8>) -> Result<(), String> {
    append_chunk(&db, &media, id, offset, data)
}

fn append_chunk(db: &Db, media: &Media, id: i64, offset: u64, data: Vec<u8>) -> Result<(), String> {
    if data.is_empty() || data.len() > MAX_CHUNK { return Err("Invalid video chunk".into()); }
    let _lock = media.writes.lock().map_err(|e| e.to_string())?;
    let post = db.post(id)?;
    if post.status != "uploading" { return Err("This video upload is closed".into()); }
    let path = media.path(id);
    let length = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    if length != offset || offset + data.len() as u64 > post.bytes as u64 { return Err("Video upload offset or size mismatch".into()); }
    let mut file = OpenOptions::new().create(true).append(true).open(path).map_err(|e| e.to_string())?;
    file.write_all(&data).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn finish_post_upload(db: State<'_, Db>, media: State<'_, Media>, id: i64) -> Result<(), String> {
    finish_upload(&db, &media, id)
}

fn finish_upload(db: &Db, media: &Media, id: i64) -> Result<(), String> {
    let _lock = media.writes.lock().map_err(|e| e.to_string())?;
    let post = db.post(id)?;
    if post.status != "uploading" { return Err("This video upload is closed".into()); }
    let mut file = fs::File::open(media.path(id)).map_err(|e| e.to_string())?;
    let length = file.metadata().map_err(|e| e.to_string())?.len();
    if length as i64 != post.bytes || !has_mp4_header(&mut file) { return Err("The upload is incomplete or is not an MP4 video".into()); }
    db.post_status(id, "draft", None)
}

/// Finished videos are immutable. Each draft gets its own directory entry so deleting
/// one draft leaves all other accounts' videos intact.
#[tauri::command(async)]
pub fn reuse_post_video(db: State<'_, Db>, media: State<'_, Media>, source: i64, id: i64) -> Result<bool, String> {
    reuse_video(&db, &media, source, id)
}

fn reuse_video(db: &Db, media: &Media, source: i64, id: i64) -> Result<bool, String> {
    let _lock = media.writes.lock().map_err(|e| e.to_string())?;
    let target = db.post(id)?;
    if target.status != "uploading" || media.path(id).exists() {
        return Err("The destination upload has already started".into());
    }
    let Ok(original) = db.post(source) else { return Ok(false) };
    if original.status == "uploading" || original.bytes != target.bytes {
        return Ok(false);
    }
    // Filesystems without hard links fall back to a normal upload.
    if fs::hard_link(media.path(source), media.path(id)).is_err() {
        return Ok(false);
    }
    db.post_status(id, "draft", None)?;
    Ok(true)
}

/// Saves a video already on this PC as a draft. Same checks as an upload from the UI.
pub(crate) fn import_draft(db: &Db, media: &Media, account_id: i64, path: &Path, caption: String, visibility: String) -> Result<i64, String> {
    if !path.is_absolute() { return Err("Give the video's full path".into()); }
    let name = path.file_name().and_then(|n| n.to_str()).ok_or("The video's file name isn't readable")?.to_string();
    // Before touching the disk, so this can't be used to look for other files.
    if !is_mp4_name(&name) { return Err("Choose an MP4 video".into()); }
    let open_error = |e: std::io::Error| format!("Could not open the video: {e}");
    // Checked before opening: opening a pipe would wait forever.
    if !fs::metadata(path).map_err(open_error)?.is_file() { return Err("The video path isn't a file".into()); }
    let mut source = fs::File::open(path).map_err(open_error)?;
    let bytes = source.metadata().map_err(open_error)?.len();
    if !has_mp4_header(&mut source) { return Err("This file is not an MP4 video".into()); }
    source.rewind().map_err(open_error)?;
    let id = create_draft(db, account_id, name, caption, visibility, i64::try_from(bytes).unwrap_or(i64::MAX))?;
    let saved = copy_video(source, &media.path(id), bytes).and_then(|()| finish_upload(db, media, id));
    if let Err(e) = saved {
        let _ = fs::remove_file(media.path(id));
        db.conn().execute("DELETE FROM posts WHERE id = ?1 AND status = 'uploading'", [id]).map_err(|e| e.to_string())?;
        return Err(e);
    }
    Ok(id)
}

fn copy_video(source: fs::File, to: &Path, bytes: u64) -> Result<(), String> {
    let mut target = fs::File::create(to).map_err(|e| e.to_string())?;
    std::io::copy(&mut source.take(bytes), &mut target).map(|_| ()).map_err(|e| format!("Could not copy the video: {e}"))
}

#[tauri::command(async)]
pub fn delete_post(db: State<'_, Db>, media: State<'_, Media>, id: i64) -> Result<(), String> {
    let _lock = media.writes.lock().map_err(|e| e.to_string())?;
    let conn = db.conn();
    let changed = conn.execute("DELETE FROM posts WHERE id = ?1 AND status IN ('draft', 'uploading', 'failed', 'ready')", [id]).map_err(|e| e.to_string())?;
    if changed == 0 { return Err("This post cannot be deleted while publishing or after submission".into()); }
    let _ = fs::remove_file(media.path(id));
    Ok(())
}

#[tauri::command]
pub async fn prepare_post(app: AppHandle, id: i64) -> Result<(), String> {
    let db = app.state::<Db>();
    let post = db.post(id)?;
    db.claim_post(id, &["draft", "failed", "ready"], "preparing")?;
    let path = app.state::<Media>().path(id);
    let result = crate::execute_job(&app, post.serial, serde_json::json!({ "action": "prepare_post", "platform": post.platform, "username": post.username, "postId": id, "filePath": path, "caption": post.caption, "visibility": post.visibility })).await;
    match result {
        Ok(_) => db.post_status(id, "ready", None),
        Err(e) => { db.post_status(id, "failed", Some(&e))?; Err(e) }
    }
}

/// Publishes the video already prepared on the phone.
#[tauri::command]
pub async fn publish_post(app: AppHandle, id: i64) -> Result<(), String> {
    publish(app, id, &["ready"], "publish_post").await
}

/// Everything in one go: upload to the phone, publish, and check it's on the profile.
#[tauri::command]
pub async fn post_now(app: AppHandle, id: i64) -> Result<(), String> {
    publish(app, id, &["draft", "failed", "ready"], "post_video").await
}

async fn publish(app: AppHandle, id: i64, from: &[&str], action: &str) -> Result<(), String> {
    let db = app.state::<Db>();
    let post = db.post(id)?;
    db.check_hold(&post.serial)?;
    if !matches!(app.state::<crate::worker::Worker>().status(), crate::worker::WorkerStatus::Ready { .. }) {
        return Err("Automation engine is not ready yet".into());
    }
    db.claim_post(id, from, "publishing")?;
    let path = app.state::<Media>().path(id);
    let result = crate::execute_job(&app, post.serial, serde_json::json!({ "action": action, "platform": post.platform, "username": post.username, "postId": id, "filePath": path, "caption": post.caption, "visibility": post.visibility })).await;
    match result {
        Ok(_) => db.post_status(id, "submitted", None),
        Err(e) => { db.post_status(id, failed_status(&e), Some(&e))?; Err(e) }
    }
}

/// Only failures known to come before Publish was pressed may be retried.
fn failed_status(error: &str) -> &'static str {
    if error.starts_with("Not posted: ") || error.starts_with(crate::alerts::HOLD) { "failed" } else { "uncertain" }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::AccountEvent;
    #[test]
    fn only_retries_failures_before_publish() {
        assert_eq!(failed_status("Not posted: caption differs"), "failed");
        assert_eq!(failed_status("Phone on hold: check it"), "failed");
        assert_eq!(failed_status("Job timed out after 900s"), "uncertain");
        assert_eq!(failed_status("Worker stopped"), "uncertain");
    }
    fn account(db: &Db) -> i64 {
        db.upsert_account("phone", "tiktok", "one", AccountEvent::Seen).unwrap();
        db.accounts(None).unwrap()[0].id
    }
    fn draft(db: &Db, account_id: i64) -> i64 {
        create_draft(db, account_id, "clip.mp4".into(), "Caption #test".into(), "private".into(), 12).unwrap()
    }
    #[test]
    fn saves_real_upload_chunks_and_rejects_incomplete_or_reordered_data() {
        let db = Db::open(std::path::Path::new(":memory:")).unwrap();
        let id = draft(&db, account(&db));
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("tapfleet-upload-{}-{stamp}", std::process::id()));
        let media = Media::new(dir.clone()).unwrap();
        assert!(append_chunk(&db, &media, id, 1, vec![0]).is_err());
        append_chunk(&db, &media, id, 0, b"\0\0\0\x0cftyp".to_vec()).unwrap();
        assert!(finish_upload(&db, &media, id).is_err());
        assert!(append_chunk(&db, &media, id, 0, vec![0]).is_err());
        append_chunk(&db, &media, id, 8, b"isom".to_vec()).unwrap();
        finish_upload(&db, &media, id).unwrap();
        assert_eq!(db.post(id).unwrap().status, "draft");
        assert_eq!(fs::read(media.path(id)).unwrap(), b"\0\0\0\x0cftypisom");
        assert!(append_chunk(&db, &media, id, 12, vec![0]).is_err());
        let second = draft(&db, account(&db));
        assert!(reuse_video(&db, &media, id, second).unwrap());
        assert_eq!(db.post(second).unwrap().status, "draft");
        assert!(append_chunk(&db, &media, second, 12, vec![1]).is_err());
        fs::remove_file(media.path(id)).unwrap();
        assert_eq!(fs::read(media.path(second)).unwrap(), b"\0\0\0\x0cftypisom");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn a_post_keeps_the_platform_of_its_account() {
        let db = Db::open(std::path::Path::new(":memory:")).unwrap();
        account(&db);
        db.upsert_account("phone", "facebook", "Ana Silva", AccountEvent::Seen).unwrap();
        let facebook = db.accounts(None).unwrap().into_iter().find(|a| a.platform == "facebook").unwrap().id;
        let id = draft(&db, facebook);
        assert_eq!(db.post(id).unwrap().platform, "facebook");
    }
    #[test]
    fn imports_a_local_video_and_leaves_nothing_behind_when_it_is_not_one() {
        let db = Db::open(Path::new(":memory:")).unwrap();
        let aid = account(&db);
        let dir = std::env::temp_dir().join(format!("tapfleet-import-{}", std::process::id()));
        let media = Media::new(dir.join("media")).unwrap();
        let import = |name: &str, bytes: &[u8]| {
            let path = dir.join(name);
            fs::write(&path, bytes).unwrap();
            import_draft(&db, &media, aid, &path, "Caption".into(), "private".into())
        };
        let id = import("clip.mp4", b"\0\0\0\x0cftypisom").unwrap();
        assert_eq!(db.post(id).unwrap().status, "draft");
        assert_eq!(fs::read(media.path(id)).unwrap(), b"\0\0\0\x0cftypisom");
        assert!(import("secret.mp4", b"not a video at all").is_err());
        assert!(import("notes.txt", b"\0\0\0\x0cftypisom").is_err());
        // Says the same whether or not the file exists.
        let probe = |name: &str| import_draft(&db, &media, aid, &dir.join(name), "Caption".into(), "private".into()).unwrap_err();
        assert_eq!(probe("notes.txt"), probe("nothing.txt"));
        assert!(import_draft(&db, &media, aid, Path::new("clip.mp4"), "Caption".into(), "private".into()).is_err());
        assert!(import_draft(&db, &media, aid, &dir, "Caption".into(), "private".into()).is_err());
        assert_eq!(db.posts().unwrap().len(), 1);
        assert_eq!(fs::read_dir(dir.join("media")).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn posting_by_hand_closes_the_plan_only_once_it_may_be_out() {
        let db = Db::open(Path::new(":memory:")).unwrap();
        let id = draft(&db, account(&db));
        db.post_status(id, "draft", None).unwrap();
        db.schedule_post(id, 2000, 1000, true).unwrap();
        let plan = || db.scheduled_posts().unwrap()[0].status.clone();
        db.post_status(id, "failed", Some("Not posted: x")).unwrap();
        assert_eq!(plan(), "scheduled");
        db.post_status(id, "submitted", None).unwrap();
        assert_eq!(plan(), "cancelled");
        assert!(db.approve_scheduled_post(id, 2000, 1000).is_err());
    }
    #[test]
    fn restart_preserves_uncertainty_instead_of_retrying_a_publish() {
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("tapfleet-post-recovery-{}-{stamp}.db", std::process::id()));
        let db = Db::open(&path).unwrap();
        let aid = account(&db);
        let ready = draft(&db, aid);
        let publishing = draft(&db, aid);
        db.post_status(ready, "ready", None).unwrap();
        db.post_status(publishing, "publishing", None).unwrap();
        drop(db);
        let reopened = Db::open(&path).unwrap();
        assert_eq!(reopened.post(ready).unwrap().status, "failed");
        assert_eq!(reopened.post(publishing).unwrap().status, "uncertain");
        assert!(reopened.claim_post(publishing, &["ready"], "publishing").is_err());
        drop(reopened);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn prevents_duplicate_publish_and_two_posts_occupying_one_phone() {
        let db = Db::open(std::path::Path::new(":memory:")).unwrap();
        let aid = account(&db);
        let one = draft(&db, aid);
        let two = draft(&db, aid);
        db.post_status(one, "draft", None).unwrap();
        db.post_status(two, "draft", None).unwrap();
        db.claim_post(one, &["draft"], "preparing").unwrap();
        assert!(db.claim_post(two, &["draft"], "preparing").is_err());
        db.post_status(one, "ready", None).unwrap();
        db.claim_post(two, &["draft"], "preparing").unwrap();
        assert_eq!(db.post(one).unwrap().status, "draft");
        db.post_status(two, "ready", None).unwrap();
        db.claim_post(two, &["ready"], "publishing").unwrap();
        assert!(db.claim_post(two, &["ready"], "publishing").is_err());
        db.post_status(two, "submitted", None).unwrap();
        assert!(db.claim_post(two, &["draft", "ready", "failed"], "preparing").is_err());
        assert!(create_draft(&db, aid, "image.png".into(), "Caption".into(), "public".into(), 12).is_err());
        db.upsert_account("phone", "instagram", "one", AccountEvent::Seen).unwrap();
        let ig = db.accounts(None).unwrap().into_iter().find(|a| a.platform == "instagram").unwrap().id;
        assert!(create_draft(&db, ig, "clip.mp4".into(), "Caption".into(), "private".into(), 12).is_err());
        assert!(create_draft(&db, ig, "clip.mp4".into(), "Caption".into(), "public".into(), 12).is_ok());
    }
}
