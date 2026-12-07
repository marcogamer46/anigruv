pub mod core;

use core::{anilist, aniskip, history, miruro, player, proxy};

#[tauri::command]
async fn fetch_catalog(tab: String, page: Option<u32>) -> Result<Vec<anilist::AnimeItem>, String> {
    anilist::fetch_catalog(&tab, page.unwrap_or(1)).await
}

#[tauri::command]
async fn search_anime(query: String) -> Result<Vec<anilist::AnimeItem>, String> {
    anilist::search_anime(&query).await
}

#[tauri::command]
async fn fetch_anime_detail(id: i64) -> Result<anilist::AnimeDetail, String> {
    anilist::fetch_detail(id).await
}

#[tauri::command]
async fn resolve_stream(
    title: String,
    romaji: Option<String>,
    episode: String,
    mode: String,
    quality: String,
    miruro_id: Option<String>,
) -> Result<miruro::StreamResolution, String> {
    if let Ok(Some(res)) =
        core::gogo::resolve_gogo_stream(&title, romaji.as_deref(), &episode, &mode, &quality).await
    {
        return Ok(res);
    }
    miruro::resolve_stream(&title, &episode, &mode, &quality, miruro_id.as_deref()).await
}

#[tauri::command]
async fn fetch_aniskip(mal_id: i64, episode: u32) -> Result<serde_json::Value, String> {
    aniskip::fetch_skip_times(mal_id, episode).await
}

#[tauri::command]
async fn fetch_schedule(query: String) -> Result<Vec<anilist::ScheduleItem>, String> {
    anilist::fetch_schedule(&query).await
}

#[tauri::command]
async fn get_hls_proxy_url() -> Result<String, String> {
    proxy::ensure_proxy_started().await
}

#[tauri::command]
async fn launch_external_player(
    player_kind: String,
    title: String,
    episode: u32,
    stream_url: String,
    referer: String,
    origin: String,
    subtitle_url: Option<String>,
    audio_url: Option<String>,
    extra_flags: Option<String>,
) -> Result<String, String> {
    player::launch_player(
        &player_kind,
        &title,
        episode,
        &stream_url,
        &referer,
        &origin,
        subtitle_url.as_deref(),
        audio_url.as_deref(),
        extra_flags.as_deref(),
    )
}

#[tauri::command]
async fn download_episode(
    title: String,
    episode: u32,
    stream_url: String,
    referer: String,
    origin: String,
    download_dir: String,
) -> Result<String, String> {
    player::download_episode(&title, episode, &stream_url, &referer, &origin, &download_dir)
}

#[tauri::command]
fn get_watch_history() -> Result<Vec<history::HistoryEntry>, String> {
    history::read_history()
}

#[tauri::command]
fn save_watch_history(entry: history::HistoryEntry) -> Result<Vec<history::HistoryEntry>, String> {
    history::upsert_history(entry)
}

#[tauri::command]
fn delete_watch_history(anilist_id: Option<i64>) -> Result<Vec<history::HistoryEntry>, String> {
    history::delete_history(anilist_id)
}

#[tauri::command]
fn detect_installed_tools() -> player::DetectedTools {
    player::detect_tools()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            fetch_catalog,
            search_anime,
            fetch_anime_detail,
            resolve_stream,
            fetch_aniskip,
            fetch_schedule,
            get_hls_proxy_url,
            launch_external_player,
            download_episode,
            get_watch_history,
            save_watch_history,
            delete_watch_history,
            detect_installed_tools,
        ])
        .run(tauri::generate_context!())
        .expect("error while running AniGruv desktop application");
}
