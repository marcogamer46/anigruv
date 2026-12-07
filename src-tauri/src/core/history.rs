use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub anilist_id: i64,
    pub mal_id: Option<i64>,
    pub title: String,
    pub cover_image: String,
    pub episode: i32,
    pub total_episodes: Option<i32>,
    pub mode: String,
    pub progress_seconds: f64,
    pub duration_seconds: f64,
    pub updated_at: String,
}

fn history_file_path() -> PathBuf {
    let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("anigruv");
    let _ = fs::create_dir_all(&dir);
    dir.join("history.json")
}

pub fn read_history() -> Result<Vec<HistoryEntry>, String> {
    let path = history_file_path();
    if !path.exists() {
        return Ok(vec![]);
    }
    let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let parsed: Vec<HistoryEntry> = serde_json::from_str(&content).unwrap_or_default();
    Ok(parsed)
}

pub fn upsert_history(entry: HistoryEntry) -> Result<Vec<HistoryEntry>, String> {
    let mut items = read_history()?;
    items.retain(|item| item.anilist_id != entry.anilist_id);
    items.insert(0, entry);
    items.truncate(100);
    let path = history_file_path();
    let json = serde_json::to_string_pretty(&items).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())?;
    Ok(items)
}

pub fn delete_history(anilist_id: Option<i64>) -> Result<Vec<HistoryEntry>, String> {
    let items = match anilist_id {
        Some(id) => {
            let mut existing = read_history()?;
            existing.retain(|item| item.anilist_id != id);
            existing
        }
        None => vec![],
    };
    let path = history_file_path();
    let json = serde_json::to_string_pretty(&items).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())?;
    Ok(items)
}
