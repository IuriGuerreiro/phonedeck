//! What AI assistants can do. The MCP server (../../../mcp) is a small Node program the
//! assistant starts; it calls this API. The rules live here, so a client can't skip them:
//! - Off until switched on in Settings → Assistants.
//! - Listens on 127.0.0.1 only, on a random port, apart from Web access.
//! - Needs its own token, new on every start. Port and token are in `mcp.json` in the data
//!   dir, which only this user can read.
//! - Only the calls in `READ` and `call` exist. There is no "post now" or "approve".
//! - Public posts wait for a person to approve them, unless that is switched off.
use std::{net::Ipv4Addr, path::{Path as FsPath, PathBuf}, sync::Arc};

use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::{db::Db, post_schedule, posting, web};

/// Commands passed on as they are. All of them only read.
const READ: [&str; 11] = [
    "list_devices", "list_accounts", "list_posts", "list_scheduled_posts", "account_snapshots", "video_readings",
    "warmup_days", "recent_runs", "live_jobs", "list_alerts", "worker_status",
];

/// Handled in `call`.
const WRITE: [&str; 4] = ["settings", "create_draft", "schedule_post", "cancel_scheduled_post"];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct McpSettings {
    pub enabled: bool,
    pub approve_public: bool,
}

impl Default for McpSettings {
    fn default() -> Self {
        Self { enabled: false, approve_public: true }
    }
}

impl Db {
    pub fn mcp_settings(&self) -> Result<McpSettings, String> {
        let v: Option<String> = self
            .conn()
            .query_row("SELECT value FROM settings WHERE key = 'mcp'", [], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        Ok(v.and_then(|v| serde_json::from_str(&v).ok()).unwrap_or_default())
    }

    pub fn set_mcp_settings(&self, s: &McpSettings) -> Result<(), String> {
        let json = serde_json::to_string(s).map_err(|e| e.to_string())?;
        self.conn()
            .execute(
                "INSERT INTO settings (key, value) VALUES ('mcp', ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                [json],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

/// The connection file and what was written to it, or why the API isn't running.
pub struct Mcp(Result<(PathBuf, String), String>);

impl Mcp {
    /// Removes the connection file on exit: another program could get the same port later.
    pub fn stop(&self) {
        if let Ok((path, text)) = &self.0 {
            // A newer start may have replaced it already.
            if std::fs::read_to_string(path).is_ok_and(|t| t == *text) {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpInfo {
    settings: McpSettings,
    /// The program an assistant has to start.
    server_path: String,
    error: Option<String>,
}

#[tauri::command(async)]
pub fn mcp_info(db: tauri::State<'_, Db>, mcp: tauri::State<'_, Mcp>) -> Result<McpInfo, String> {
    let dir = FsPath::new(env!("CARGO_MANIFEST_DIR")).join("../../mcp");
    let dir = dir.canonicalize().unwrap_or(dir);
    Ok(McpInfo { settings: db.mcp_settings()?, server_path: dir.join("src/main.ts").display().to_string(), error: mcp.0.as_ref().err().cloned() })
}

#[tauri::command(async)]
pub fn set_mcp(db: tauri::State<'_, Db>, settings: McpSettings) -> Result<(), String> {
    db.set_mcp_settings(&settings)
}

#[derive(Clone)]
struct Ctx {
    app: AppHandle,
    token: Arc<String>,
}

/// Never fails the app: a problem ends up in `McpInfo.error`.
pub fn start(app: &AppHandle, data_dir: &FsPath) -> Mcp {
    Mcp(listen(app, data_dir))
}

fn listen(app: &AppHandle, data_dir: &FsPath) -> Result<(PathBuf, String), String> {
    let listener = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|e| format!("Could not listen: {e}"))?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = web::random_hex(24);
    let info = json!({ "url": format!("http://127.0.0.1:{port}"), "token": token }).to_string();
    let path = data_dir.join("mcp.json");
    write_private(&path, &info).map_err(|e| format!("Could not save mcp.json: {e}"))?;

    let ctx = Ctx { app: app.clone(), token: Arc::new(token) };
    let router = Router::new().route("/{name}", post(handle)).with_state(ctx);
    tauri::async_runtime::spawn(async move {
        let served = match tokio::net::TcpListener::from_std(listener) {
            Ok(l) => axum::serve(l, router).await,
            Err(e) => Err(e),
        };
        if let Err(e) = served {
            eprintln!("[mcp] server stopped: {e}");
        }
    });
    Ok((path, info))
}

/// A new file each time, readable by this user only from the moment it exists.
fn write_private(path: &FsPath, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    if let Err(e) = std::fs::remove_file(path) {
        if e.kind() != std::io::ErrorKind::NotFound {
            return Err(e);
        }
    }
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(text.as_bytes())
}

/// Everything that must hold before a call runs.
fn check(db: &Db, token: &str, headers: &HeaderMap, name: &str) -> Result<(), (StatusCode, String)> {
    // Browsers send this; assistants don't.
    if headers.contains_key(header::ORIGIN) {
        return Err((StatusCode::FORBIDDEN, "Not available to web pages".into()));
    }
    if !web::has_bearer(headers, token) {
        return Err((StatusCode::UNAUTHORIZED, "Missing or wrong token".into()));
    }
    if !db.mcp_settings().map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?.enabled {
        return Err((StatusCode::FORBIDDEN, "Assistant access is off. Turn it on in Tapfleet: Settings → Assistants.".into()));
    }
    if !READ.contains(&name) && !WRITE.contains(&name) {
        return Err((StatusCode::BAD_REQUEST, format!("Not available to assistants: {name}")));
    }
    Ok(())
}

async fn handle(State(ctx): State<Ctx>, Path(name): Path<String>, headers: HeaderMap, body: String) -> Response {
    if let Err(refused) = check(&ctx.app.state::<Db>(), &ctx.token, &headers, &name) {
        return refused.into_response();
    }
    let args: Value = match serde_json::from_str(if body.is_empty() { "{}" } else { &body }) {
        Ok(v) => v,
        Err(e) => return (StatusCode::BAD_REQUEST, format!("Bad JSON: {e}")).into_response(),
    };
    match call(&ctx.app, &name, args).await {
        Ok(v) => Json(v).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

async fn call(app: &AppHandle, name: &str, a: Value) -> Result<Value, String> {
    if READ.contains(&name) {
        return match web::dispatch(app, name, a).await? {
            web::Reply::Json(v) => Ok(v),
            web::Reply::Bytes(_) => Err("Not available to assistants".into()),
        };
    }
    match name {
        "settings" => {
            let settings = web::blocking(app, |x| x.state::<Db>().mcp_settings()).await??;
            Ok(json!(settings))
        }
        // Reads the video from this PC's disk: the assistant sends a path, not the file.
        "create_draft" => {
            let (account_id, path, caption, visibility): (i64, String, String, String) =
                (web::arg(&a, "accountId")?, web::arg(&a, "path")?, web::arg(&a, "caption")?, web::arg(&a, "visibility")?);
            let id = web::blocking(app, move |x| {
                posting::import_draft(&x.state::<Db>(), &x.state::<posting::Media>(), account_id, FsPath::new(&path), caption, visibility)
            })
            .await??;
            Ok(json!({ "postId": id }))
        }
        "schedule_post" => {
            let (id, run_at): (i64, i64) = (web::arg(&a, "postId")?, web::arg(&a, "runAt")?);
            let planned = web::blocking(app, move |x| {
                let db = x.state::<Db>();
                post_schedule::schedule(&db, id, run_at, db.mcp_settings()?.approve_public)
            })
            .await??;
            Ok(json!(planned))
        }
        "cancel_scheduled_post" => {
            let id: i64 = web::arg(&a, "postId")?;
            web::blocking(app, move |x| x.state::<Db>().cancel_scheduled_post(id)).await??;
            Ok(Value::Null)
        }
        other => Err(format!("Not available to assistants: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_off_and_asks_for_approval_by_default() {
        let db = Db::open(FsPath::new(":memory:")).unwrap();
        assert_eq!(db.mcp_settings().unwrap(), McpSettings { enabled: false, approve_public: true });
        // A setting missing from an older save keeps the safe default.
        assert!(serde_json::from_str::<McpSettings>(r#"{"enabled":true}"#).unwrap().approve_public);
        let on = McpSettings { enabled: true, approve_public: false };
        db.set_mcp_settings(&on).unwrap();
        assert_eq!(db.mcp_settings().unwrap(), on);
    }

    #[test]
    fn refuses_calls_without_token_while_off_from_web_pages_or_not_on_the_list() {
        let db = Db::open(FsPath::new(":memory:")).unwrap();
        let headers = |token: &str| HeaderMap::from_iter([(header::AUTHORIZATION, format!("Bearer {token}").parse().unwrap())]);
        let code = |h: &HeaderMap, name: &str| check(&db, "good", h, name).map_err(|(code, _)| code.as_u16());
        assert_eq!(code(&headers("good"), "list_posts"), Err(403), "off by default");
        db.set_mcp_settings(&McpSettings { enabled: true, ..Default::default() }).unwrap();
        assert_eq!(code(&HeaderMap::new(), "list_posts"), Err(401));
        assert_eq!(code(&headers("bad"), "list_posts"), Err(401));
        let mut page = headers("good");
        page.insert(header::ORIGIN, "http://localhost:3000".parse().unwrap());
        assert_eq!(code(&page, "list_posts"), Err(403));
        for name in READ.iter().chain(&WRITE) {
            assert_eq!(code(&headers("good"), name), Ok(()), "{name}");
        }
        for name in [
            "post_now", "publish_post", "prepare_post", "approve_scheduled_post", "dismiss_scheduled_post", "delete_post",
            "delete_account", "set_mcp", "mcp_info", "web_info", "run_job", "resolve_alert", "",
        ] {
            assert_eq!(code(&headers("good"), name), Err(400), "{name}");
        }
    }

    #[test]
    fn exit_removes_only_its_own_connection_file() {
        let path = std::env::temp_dir().join(format!("tapfleet-mcp-exit-{}.json", std::process::id()));
        let mcp = Mcp(Ok((path.clone(), "mine".into())));
        std::fs::write(&path, "newer").unwrap();
        mcp.stop();
        assert!(path.exists());
        std::fs::write(&path, "mine").unwrap();
        mcp.stop();
        assert!(!path.exists());
    }

    #[cfg(unix)]
    #[test]
    fn connection_file_is_private_even_over_an_open_one() {
        use std::os::unix::fs::PermissionsExt;
        let path = std::env::temp_dir().join(format!("tapfleet-mcp-{}.json", std::process::id()));
        std::fs::write(&path, "old").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        write_private(&path, "new").unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "new");
        std::fs::remove_file(path).unwrap();
    }
}
