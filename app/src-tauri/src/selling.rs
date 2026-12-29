use crate::db::Db;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::PathBuf,
    sync::Mutex,
};
use tauri::{AppHandle, Manager, State};

pub struct SaleMedia {
    dir: PathBuf,
    writes: Mutex<()>,
}
impl SaleMedia {
    pub fn new(dir: PathBuf) -> std::io::Result<Self> {
        fs::create_dir_all(&dir)?;
        Ok(Self {
            dir,
            writes: Mutex::new(()),
        })
    }
    fn path(&self, id: i64) -> PathBuf {
        self.dir.join(format!("{id}.png"))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaleDraft {
    title: String,
    description: String,
    price_minor: i64,
    currency: String,
    condition: String,
    marketplace: String,
    transport: String,
    serial: String,
    photo_bytes: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleItem {
    id: i64,
    title: String,
    description: String,
    price_minor: i64,
    currency: String,
    condition: String,
    marketplace: String,
    transport: String,
    status: String,
    serial: Option<String>,
    photo_bytes: i64,
    remote_url: Option<String>,
    error: Option<String>,
}

fn save(db: &Db, draft: SaleDraft) -> Result<i64, String> {
    let title = draft.title.trim();
    if draft.serial.trim().is_empty()
        || draft.photo_bytes < 8
        || draft.photo_bytes > 8 * 1024 * 1024
    {
        return Err("Choose a phone and PNG photo up to 8 MB".into());
    }
    if draft.marketplace == "wallapop"
        && (title.chars().count() > 50
            || draft.description.chars().count() > 640
            || draft.currency != "EUR")
    {
        return Err(
            "Wallapop needs EUR, a title up to 50 characters, and description up to 640 characters"
                .into(),
        );
    }
    if title.is_empty()
        || title.chars().count() > 200
        || draft.description.len() > 20000
        || draft.price_minor <= 0
    {
        return Err("Enter a title up to 200 characters, description up to 20000 bytes, and a positive price".into());
    }
    if !["EUR", "GBP", "USD"].contains(&draft.currency.as_str())
        || !["new", "like_new", "good", "fair", "for_parts"].contains(&draft.condition.as_str())
        || !["ebay", "vinted", "wallapop", "olx"].contains(&draft.marketplace.as_str())
        || !(draft.transport == "phone"
            || (draft.transport == "api" && draft.marketplace == "ebay"))
    {
        return Err(
            "Choose a supported currency, condition, marketplace and publishing route".into(),
        );
    }
    let mut conn = db.conn();
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO sale_items(title, description, price_minor, currency, condition, photo_bytes) VALUES (?1,?2,?3,?4,?5,?6)", params![title, draft.description, draft.price_minor, draft.currency, draft.condition, draft.photo_bytes]).map_err(|e| e.to_string())?;
    let id = tx.last_insert_rowid();
    tx.execute(
        "INSERT INTO sale_listings(item_id, marketplace, transport, serial) VALUES (?1,?2,?3,?4)",
        params![id, draft.marketplace, draft.transport, draft.serial],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(id)
}

#[tauri::command(async)]
pub fn create_sale_item(db: State<'_, Db>, draft: SaleDraft) -> Result<i64, String> {
    save(&db, draft)
}

#[tauri::command(async)]
pub fn list_sale_items(db: State<'_, Db>) -> Result<Vec<SaleItem>, String> {
    list(&db)
}

fn list(db: &Db) -> Result<Vec<SaleItem>, String> {
    let conn = db.conn();
    let mut stmt = conn.prepare("SELECT i.id,i.title,i.description,i.price_minor,i.currency,i.condition,l.marketplace,l.transport,l.status,l.serial,i.photo_bytes,l.remote_url,l.error FROM sale_items i JOIN sale_listings l ON l.item_id=i.id ORDER BY i.id DESC").map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(SaleItem {
                id: r.get(0)?,
                title: r.get(1)?,
                description: r.get(2)?,
                price_minor: r.get(3)?,
                currency: r.get(4)?,
                condition: r.get(5)?,
                marketplace: r.get(6)?,
                transport: r.get(7)?,
                status: r.get(8)?,
                serial: r.get(9)?,
                photo_bytes: r.get(10)?,
                remote_url: r.get(11)?,
                error: r.get(12)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn listing_transitions_prevent_duplicates_and_preserve_remote_identity() {
        let db = Db::open(std::path::Path::new(":memory:")).unwrap();
        let make = || SaleDraft {
            title: "Notebook".into(),
            description: "Used".into(),
            price_minor: 500,
            currency: "EUR".into(),
            condition: "good".into(),
            marketplace: "wallapop".into(),
            transport: "phone".into(),
            serial: "phone".into(),
            photo_bytes: 8,
        };
        let first = save(&db, make()).unwrap();
        let second = save(&db, make()).unwrap();
        assert!(claim(&db, first, "publish").is_err());
        claim(&db, first, "prepare").unwrap();
        assert!(claim(&db, second, "prepare").is_err());
        db.conn()
            .execute(
                "UPDATE sale_listings SET status='ready' WHERE item_id=?1",
                [first],
            )
            .unwrap();
        claim(&db, first, "publish").unwrap();
        assert!(claim(&db, first, "publish").is_err());
        db.conn().execute("UPDATE sale_listings SET status='published', remote_url='https://pt.wallapop.com/item/notebook-123' WHERE item_id=?1", [first]).unwrap();
        assert!(claim(&db, first, "prepare").is_err());
        let deleting = claim(&db, first, "delete").unwrap();
        assert_eq!(
            deleting.remote_url.as_deref(),
            Some("https://pt.wallapop.com/item/notebook-123")
        );
        assert!(claim(&db, first, "delete").is_err());
    }

    #[test]
    fn draft_is_atomic_and_routes_are_validated() {
        let db = Db::open(std::path::Path::new(":memory:")).unwrap();
        let draft = |market: &str, transport: &str| SaleDraft {
            title: " Camera ".into(),
            description: "Used camera".into(),
            price_minor: 12500,
            currency: "EUR".into(),
            condition: "good".into(),
            marketplace: market.into(),
            transport: transport.into(),
            serial: "phone".into(),
            photo_bytes: 8,
        };
        assert!(save(&db, draft("vinted", "api")).is_err());
        assert_eq!(save(&db, draft("ebay", "api")).unwrap(), 1);
        assert_eq!(save(&db, draft("ebay", "phone")).unwrap(), 2);
        let conn = db.conn();
        let count: i64 = conn
            .query_row(
                "SELECT count(*) FROM sale_listings WHERE status='draft'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 2);
    }
}

fn item(db: &Db, id: i64) -> Result<SaleItem, String> {
    list(db)?
        .into_iter()
        .find(|i| i.id == id)
        .ok_or("Listing not found".into())
}

#[tauri::command(async)]
pub fn upload_sale_photo(
    db: State<'_, Db>,
    media: State<'_, SaleMedia>,
    id: i64,
    offset: u64,
    data: Vec<u8>,
) -> Result<(), String> {
    let _lock = media.writes.lock().map_err(|e| e.to_string())?;
    let row = item(&db, id)?;
    if !matches!(row.status.as_str(), "draft" | "failed")
        || data.is_empty()
        || data.len() > 384 * 1024
    {
        return Err("Photo upload is closed or chunk is invalid".into());
    }
    if offset == 0 && !data.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("Choose a PNG photo".into());
    }
    let path = media.path(id);
    let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    if size != offset || offset + data.len() as u64 > row.photo_bytes as u64 {
        return Err("Photo upload offset or size mismatch".into());
    }
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .and_then(|mut f| f.write_all(&data))
        .map_err(|e| e.to_string())
}

fn claim(db: &Db, id: i64, operation: &str) -> Result<SaleItem, String> {
    let row = item(db, id)?;
    if row.marketplace != "wallapop" || row.transport != "phone" {
        return Err("Phone publishing is currently available for Wallapop".into());
    }
    let allowed = match operation {
        "prepare" | "resume" => matches!(row.status.as_str(), "draft" | "failed" | "ready"),
        "publish" => row.status == "ready",
        "delete" => {
            matches!(row.status.as_str(), "published" | "uncertain") && row.remote_url.is_some()
        }
        _ => false,
    };
    if !allowed {
        return Err(format!(
            "Cannot {operation} a listing with status {}",
            row.status
        ));
    }
    let conn = db.conn();
    let busy: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM sale_listings WHERE serial=?1 AND status IN ('preparing','publishing'))", [&row.serial], |r| r.get(0)).map_err(|e| e.to_string())?;
    if busy {
        return Err("Another listing is running on this phone".into());
    }
    let status = if operation == "prepare" || operation == "resume" {
        "preparing"
    } else {
        "publishing"
    };
    let changed = conn.execute("UPDATE sale_listings SET status=?2,operation=?3,error=NULL WHERE item_id=?1 AND status=?4", params![id,status,operation,row.status]).map_err(|e| e.to_string())?;
    if changed != 1 {
        return Err("Listing changed. Refresh and retry.".into());
    }
    Ok(row)
}

#[tauri::command]
pub async fn control_sale_listing(
    app: AppHandle,
    id: i64,
    operation: String,
) -> Result<(), String> {
    let db = app.state::<Db>();
    let row = item(&db, id)?;
    let serial = row.serial.clone().ok_or("Choose a phone for this draft")?;
    db.check_hold(&serial)?;
    if !matches!(
        app.state::<crate::worker::Worker>().status(),
        crate::worker::WorkerStatus::Ready { .. }
    ) {
        return Err("Automation engine is not ready".into());
    }
    let photo = app.state::<SaleMedia>().path(id);
    if operation == "prepare"
        && fs::metadata(&photo).map(|m| m.len()).unwrap_or(0) != row.photo_bytes as u64
    {
        return Err("Finish uploading the photo first".into());
    }
    let row = claim(&db, id, &operation)?;
    let job = match operation.as_str() {
        "prepare" | "resume" => {
            serde_json::json!({"action": if operation == "resume" {"finish_listing"} else {"prepare_listing"},"listingId":id,"title":row.title,"description":row.description,"condition":row.condition,"priceMinor":row.price_minor,"filePath":photo})
        }
        "publish" => serde_json::json!({"action":"publish_listing","listingId":id}),
        "delete" => serde_json::json!({"action":"delete_listing","remoteUrl":row.remote_url}),
        _ => unreachable!(),
    };
    let result = crate::execute_job(&app, serial, job).await;
    let (status, remote_url, error) = match result {
        Ok(value) => {
            let status = match operation.as_str() {
                "prepare" | "resume" => "ready",
                "publish" => "published",
                _ => "ended",
            };
            (status, value["remoteUrl"].as_str().map(str::to_owned), None)
        }
        Err(e) => {
            let status =
                if operation == "prepare" || operation == "resume" || e.starts_with("Not posted: ")
                {
                    "failed"
                } else {
                    "uncertain"
                };
            (status, None, Some(e))
        }
    };
    db.conn().execute("UPDATE sale_listings SET status=?2,remote_url=COALESCE(?3,remote_url),error=?4 WHERE item_id=?1", params![id,status,remote_url,error]).map_err(|e| e.to_string())?;
    error.map_or(Ok(()), Err)
}
