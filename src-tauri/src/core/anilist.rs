use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;

const ANILIST_ENDPOINT: &str = "https://graphql.anilist.co";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnimeTitle {
    pub english: Option<String>,
    pub romaji: String,
    pub native: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiringInfo {
    pub episode: i32,
    pub time_until_airing: i64,
    pub airing_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnimeItem {
    pub id: i64,
    pub mal_id: Option<i64>,
    pub title: AnimeTitle,
    pub display_title: String,
    pub cover_image: String,
    pub banner_image: Option<String>,
    pub description: String,
    pub episodes: Option<i32>,
    pub duration: Option<i32>,
    pub status: String,
    pub season_year: Option<i32>,
    pub season: Option<String>,
    pub format: Option<String>,
    pub average_score: Option<i32>,
    pub genres: Vec<String>,
    pub next_airing_episode: Option<AiringInfo>,
    pub trailer_url: Option<String>,
    pub trailer_thumbnail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnimeDetail {
    pub anime: AnimeItem,
    pub episode_numbers: Vec<i32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCover {
    extra_large: Option<String>,
    large: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawTrailer {
    id: String,
    site: String,
    thumbnail: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMedia {
    id: i64,
    id_mal: Option<i64>,
    title: AnimeTitle,
    cover_image: Option<RawCover>,
    banner_image: Option<String>,
    description: Option<String>,
    episodes: Option<i32>,
    duration: Option<i32>,
    status: Option<String>,
    season_year: Option<i32>,
    season: Option<String>,
    format: Option<String>,
    average_score: Option<i32>,
    genres: Option<Vec<String>>,
    next_airing_episode: Option<AiringInfo>,
    trailer: Option<RawTrailer>,
}

const MEDIA_FIELDS: &str = r#"
    id
    idMal
    title { english romaji native }
    coverImage { extraLarge large }
    bannerImage
    description(asHtml: false)
    episodes
    duration
    status
    seasonYear
    season
    format
    averageScore
    genres
    nextAiringEpisode { episode timeUntilAiring airingAt }
    trailer { id site thumbnail }
"#;

fn clean_description(raw: Option<String>) -> String {
    match raw {
        Some(text) => text
            .replace("<br>", "\n")
            .replace("<br/>", "\n")
            .replace("<i>", "")
            .replace("</i>", "")
            .replace("<b>", "")
            .replace("</b>", "")
            .replace("\n\n\n", "\n\n")
            .trim()
            .to_string(),
        None => "No synopsis available.".to_string(),
    }
}

fn map_media(m: RawMedia) -> AnimeItem {
    let display_title = m
        .title
        .english
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| m.title.romaji.clone());

    let cover_image = m
        .cover_image
        .as_ref()
        .and_then(|c| c.extra_large.clone().or_else(|| c.large.clone()))
        .unwrap_or_default();

    let (trailer_url, trailer_thumbnail) = match m.trailer {
        Some(t) if t.site == "youtube" => (
            Some(format!(
                "https://www.youtube-nocookie.com/embed/{}?autoplay=1&rel=0",
                t.id
            )),
            t.thumbnail,
        ),
        _ => (None, None),
    };

    AnimeItem {
        id: m.id,
        mal_id: m.id_mal,
        title: m.title,
        display_title,
        cover_image,
        banner_image: m.banner_image,
        description: clean_description(m.description),
        episodes: m.episodes,
        duration: m.duration,
        status: m.status.unwrap_or_else(|| "UNKNOWN".to_string()),
        season_year: m.season_year,
        season: m.season,
        format: m.format,
        average_score: m.average_score,
        genres: m.genres.unwrap_or_default().into_iter().take(4).collect(),
        next_airing_episode: m.next_airing_episode,
        trailer_url,
        trailer_thumbnail,
    }
}

pub async fn fetch_catalog(tab: &str, page: u32) -> Result<Vec<AnimeItem>, String> {
    let sort = match tab {
        "popular" => vec!["POPULARITY_DESC"],
        "airing" => vec!["TRENDING_DESC", "POPULARITY_DESC"],
        _ => vec!["TRENDING_DESC"],
    };
    let status_filter = if tab == "airing" {
        ", status: RELEASING"
    } else {
        ""
    };

    let query = format!(
        "query ($page: Int, $sort: [MediaSort]) {{ Page(page: $page, perPage: 24) {{ media(type: ANIME, sort: $sort, isAdult: false{}) {{ {} }} }} }}",
        status_filter, MEDIA_FIELDS
    );

    let client = Client::new();
    let res = client
        .post(ANILIST_ENDPOINT)
        .json(&json!({ "query": query, "variables": { "page": page, "sort": sort } }))
        .send()
        .await
        .map_err(|e| format!("AniList network error: {}", e))?;

    if !res.status().is_success() {
        return Err(format!("AniList returned HTTP {}", res.status()));
    }

    let payload: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("AniList parse error: {}", e))?;

    if let Some(err_msg) = payload["errors"][0]["message"].as_str() {
        return Err(err_msg.to_string());
    }

    let media_val = payload["data"]["Page"]["media"].clone();
    let items: Vec<RawMedia> =
        serde_json::from_value(media_val).map_err(|e| format!("AniList decode error: {}", e))?;

    Ok(items.into_iter().map(map_media).collect())
}

pub async fn search_anime(query_str: &str) -> Result<Vec<AnimeItem>, String> {
    if query_str.trim().is_empty() {
        return Ok(vec![]);
    }

    let query = format!(
        "query ($search: String) {{ Page(page: 1, perPage: 24) {{ media(search: $search, type: ANIME, isAdult: false, sort: [SEARCH_MATCH, POPULARITY_DESC]) {{ {} }} }} }}",
        MEDIA_FIELDS
    );

    let client = Client::new();
    let res = client
        .post(ANILIST_ENDPOINT)
        .json(&json!({ "query": query, "variables": { "search": query_str } }))
        .send()
        .await
        .map_err(|e| format!("AniList search error: {}", e))?;

    if !res.status().is_success() {
        return Err(format!("AniList search returned HTTP {}", res.status()));
    }

    let payload: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("AniList parse error: {}", e))?;

    if let Some(err_msg) = payload["errors"][0]["message"].as_str() {
        return Err(err_msg.to_string());
    }

    let media_val = payload["data"]["Page"]["media"].clone();
    let items: Vec<RawMedia> =
        serde_json::from_value(media_val).map_err(|e| format!("AniList decode error: {}", e))?;

    Ok(items.into_iter().map(map_media).collect())
}

pub async fn fetch_detail(id: i64) -> Result<AnimeDetail, String> {
    let query = format!(
        "query ($id: Int) {{ Media(id: $id, type: ANIME) {{ {} }} }}",
        MEDIA_FIELDS
    );

    let client = Client::new();
    let res = client
        .post(ANILIST_ENDPOINT)
        .json(&json!({ "query": query, "variables": { "id": id } }))
        .send()
        .await
        .map_err(|e| format!("AniList detail error: {}", e))?;

    if !res.status().is_success() {
        return Err(format!("AniList detail returned HTTP {}", res.status()));
    }

    let payload: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("AniList parse error: {}", e))?;

    if let Some(err_msg) = payload["errors"][0]["message"].as_str() {
        return Err(err_msg.to_string());
    }

    let media: RawMedia = serde_json::from_value(payload["data"]["Media"].clone())
        .map_err(|e| format!("AniList detail decode error: {}", e))?;

    let anime = map_media(media);
    let aired_count = if let Some(ref next) = anime.next_airing_episode {
        (next.episode - 1).max(1)
    } else {
        anime.episodes.unwrap_or(12)
    };
    let episode_numbers = (1..=aired_count.min(2000)).collect();

    Ok(AnimeDetail {
        anime,
        episode_numbers,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleItem {
    pub id: String,
    pub title: String,
    pub route: String,
    pub status: String,
    pub year: Option<i32>,
    pub next_sub_episode: Option<i32>,
    pub next_sub_time: Option<String>,
    pub next_dub_time: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawScheduleEntry {
    id: String,
    title: String,
    route: String,
    status: String,
    year: Option<i32>,
    sub_time: Option<String>,
    dub_time: Option<String>,
    episode_number: Option<i32>,
}

#[derive(Debug, Deserialize)]
struct RawScheduleResponse {
    anime: Option<Vec<RawScheduleEntry>>,
}

pub async fn fetch_schedule(query_str: &str) -> Result<Vec<ScheduleItem>, String> {
    let trimmed = query_str.trim();
    let url = if trimmed.is_empty() {
        "https://animeschedule.net/api/v3/anime?page=1".to_string()
    } else {
        format!(
            "https://animeschedule.net/api/v3/anime?q={}",
            urlencoding::encode(trimmed)
        )
    };

    let client = Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0")
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = match client.get(&url).send().await {
        Ok(r) if r.status().is_success() => r,
        _ => return Ok(vec![]),
    };

    let parsed: RawScheduleResponse = match resp.json().await {
        Ok(p) => p,
        Err(_) => return Ok(vec![]),
    };

    let items = parsed
        .anime
        .unwrap_or_default()
        .into_iter()
        .take(24)
        .map(|a| ScheduleItem {
            id: a.id,
            title: a.title,
            route: a.route,
            status: a.status,
            year: a.year,
            next_sub_episode: a.episode_number,
            next_sub_time: a.sub_time,
            next_dub_time: a.dub_time,
        })
        .collect();

    Ok(items)
}
