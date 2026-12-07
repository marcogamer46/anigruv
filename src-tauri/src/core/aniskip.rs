use reqwest::Client;

pub async fn fetch_skip_times(mal_id: i64, episode: u32) -> Result<serde_json::Value, String> {
    let url = format!(
        "https://api.aniskip.com/v2/skip-times/{}/{}?types=op&types=ed&types=recap&episodeLength=1440",
        mal_id, episode
    );
    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(6))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Ok(serde_json::json!({ "found": false, "results": [] }));
    }
    resp.json::<serde_json::Value>()
        .await
        .map_err(|e| e.to_string())
}
