use regex::Regex;
use reqwest::Client;
use serde::{Deserialize, Serialize};

const MIRURO_BASE: &str = "https://miruro.cx";
const USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleTrack {
    pub label: String,
    pub url: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkipInterval {
    pub skip_type: String,
    pub start_time: f64,
    pub end_time: f64,
    pub episode_length: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamSource {
    pub quality: String,
    pub server: String,
    pub url: String,
    pub referer: String,
    pub origin: String,
    pub is_hls: bool,
    pub audio_url: Option<String>,
    pub subtitle_url: Option<String>,
    pub subtitles: Option<Vec<SubtitleTrack>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamResolution {
    pub ok: bool,
    pub cloudflare_blocked: bool,
    pub message: Option<String>,
    pub sources: Vec<StreamSource>,
    pub selected: Option<StreamSource>,
    pub cli_command: String,
    pub skip_intervals: Option<Vec<SkipInterval>>,
}

pub fn resolve_playlist_url(entry: &str, master_url: &str) -> String {
    let trimmed = entry.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return trimmed.to_string();
    }
    if trimmed.starts_with("//") {
        return format!("https:{}", trimmed);
    }
    let clean_master = master_url.split('?').next().unwrap_or(master_url);
    if trimmed.starts_with('/') {
        if let Some(scheme_idx) = clean_master.find("://") {
            let after_scheme = &clean_master[scheme_idx + 3..];
            if let Some(slash_idx) = after_scheme.find('/') {
                let origin = &clean_master[..scheme_idx + 3 + slash_idx];
                return format!("{}{}", origin, trimmed);
            }
        }
    }
    if let Some(last_slash) = clean_master.rfind('/') {
        return format!("{}{}", &clean_master[..=last_slash], trimmed);
    }
    trimmed.to_string()
}

pub fn parse_m3u8_variants(playlist: &str, master_url: &str) -> Vec<(String, String)> {
    let normalized = playlist.replace('\r', "");
    let lines: Vec<&str> = normalized.lines().map(|l| l.trim()).collect();
    let res_re = Regex::new(r"RESOLUTION=\d+x(\d+)").unwrap();
    let mut variants: Vec<(u32, String, String)> = Vec::new();

    for i in 0..lines.len() {
        if lines[i].starts_with("#EXT-X-STREAM-INF:") {
            if let Some(next_line) = lines.get(i + 1) {
                if !next_line.is_empty() && !next_line.starts_with('#') {
                    let height = res_re
                        .captures(lines[i])
                        .and_then(|c| c.get(1))
                        .and_then(|m| m.as_str().parse::<u32>().ok())
                        .unwrap_or(0);
                    let label = if height > 0 {
                        format!("{}p", height)
                    } else {
                        "auto".to_string()
                    };
                    variants.push((height, label, resolve_playlist_url(next_line, master_url)));
                }
            }
        }
    }

    variants.sort_by(|a, b| b.0.cmp(&a.0));
    variants
        .into_iter()
        .map(|(_, label, url)| (label, url))
        .collect()
}

pub fn select_quality(sources: &[StreamSource], preferred: &str) -> Option<StreamSource> {
    if sources.is_empty() {
        return None;
    }
    if preferred != "best" {
        if let Some(exact) = sources
            .iter()
            .find(|s| s.quality.eq_ignore_ascii_case(preferred))
        {
            return Some(exact.clone());
        }
    }
    Some(sources[0].clone())
}

pub async fn resolve_stream(
    title: &str,
    episode: &str,
    mode: &str,
    quality: &str,
    miruro_id: Option<&str>,
) -> Result<StreamResolution, String> {
    let mode_flag = if mode == "dub" { " --dub" } else { "" };
    let q_flag = if quality != "best" {
        format!(" -q {}", quality)
    } else {
        String::new()
    };
    let cli_command = format!(
        "ani-cli{}{} -e {} \"{}\"",
        mode_flag,
        q_flag,
        episode,
        title.replace('"', "\\\"")
    );

    let client = Client::builder()
        .user_agent(USER_AGENT)
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;

    let slug = match miruro_id {
        Some(id) if !id.is_empty() => id.to_string(),
        _ => {
            let search_url = format!("{}/search?q={}", MIRURO_BASE, urlencoding::encode(title));
            let resp = client.get(&search_url).send().await.map_err(|e| e.to_string())?;
            let status = resp.status();
            let body = resp.text().await.map_err(|e| e.to_string())?;
            if status.as_u16() == 403 || body.contains("<title>Just a moment") {
                return Ok(StreamResolution {
                    ok: false,
                    cloudflare_blocked: true,
                    message: Some("Miruro returned a Cloudflare challenge. Configure a custom proxy or paste a direct stream URL.".to_string()),
                    sources: vec![],
                    selected: None,
                    cli_command,
                    skip_intervals: None,
                });
            }
            let slug_re = Regex::new(r#"\{id:"([^"]+)""#).unwrap();
            match slug_re.captures(&body).and_then(|c| c.get(1)) {
                Some(m) => m.as_str().to_string(),
                None => {
                    return Ok(StreamResolution {
                        ok: false,
                        cloudflare_blocked: false,
                        message: Some("No matching Miruro stream entry found for this title.".to_string()),
                        sources: vec![],
                        selected: None,
                        cli_command,
                        skip_intervals: None,
                    });
                }
            }
        }
    };

    let watch_url = format!(
        "{}/watch/{}/x?ep={}",
        MIRURO_BASE,
        urlencoding::encode(&slug),
        urlencoding::encode(episode)
    );
    let resp = client.get(&watch_url).send().await.map_err(|e| e.to_string())?;
    let status = resp.status();
    let html = resp.text().await.map_err(|e| e.to_string())?;

    if status.as_u16() == 403 || html.contains("<title>Just a moment") {
        return Ok(StreamResolution {
            ok: false,
            cloudflare_blocked: true,
            message: Some("Miruro returned a Cloudflare challenge on this network.".to_string()),
            sources: vec![],
            selected: None,
            cli_command,
            skip_intervals: None,
        });
    }

    let tracks_re = Regex::new(r"(?s)tracks:\[(.*?)\],config:").unwrap();
    let tracks_block = match tracks_re.captures(&html).and_then(|c| c.get(1)) {
        Some(m) => m.as_str(),
        None => {
            return Ok(StreamResolution {
                ok: false,
                cloudflare_blocked: false,
                message: Some("No stream tracks found for this episode.".to_string()),
                sources: vec![],
                selected: None,
                cli_command,
                skip_intervals: None,
            });
        }
    };

    let wanted = if mode == "dub" {
        vec!["dub"]
    } else {
        vec!["ssub", "sub"]
    };
    let url_re = Regex::new(r#"url:"(https?:[^"]+)""#).unwrap();
    let ref_re = Regex::new(r#"Referer:"([^"]+)""#).unwrap();
    let orig_re = Regex::new(r#"Origin:"([^"]+)""#).unwrap();
    let sub_re = Regex::new(r#"file:"(https?:[^"]+\.vtt[^"]*)""#).unwrap();

    let mut sources: Vec<StreamSource> = Vec::new();
    for kind in wanted {
        let marker = format!("{{track:\"{}\"", kind);
        if let Some(pos) = tracks_block.find(&marker) {
            let slice = &tracks_block[pos..(pos + 6000).min(tracks_block.len())];
            let referer = ref_re
                .captures(slice)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str().to_string())
                .unwrap_or_else(|| MIRURO_BASE.to_string());
            let origin = orig_re
                .captures(slice)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str().to_string())
                .unwrap_or_else(|| MIRURO_BASE.to_string());
            let subtitle_url = sub_re
                .captures(slice)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str().to_string());

            for cap in url_re.captures_iter(slice) {
                let stream_url = cap[1].to_string();
                let is_hls = stream_url.contains(".m3u8");
                if is_hls {
                    if let Ok(m3u8_resp) = client
                        .get(&stream_url)
                        .header("Referer", &referer)
                        .header("Origin", &origin)
                        .send()
                        .await
                    {
                        if let Ok(m3u8_text) = m3u8_resp.text().await {
                            let variants = parse_m3u8_variants(&m3u8_text, &stream_url);
                            if !variants.is_empty() {
                                for (q, v_url) in variants {
                                    sources.push(StreamSource {
                                        quality: q,
                                        server: "miruro".to_string(),
                                        url: v_url,
                                        referer: referer.clone(),
                                        origin: origin.clone(),
                                        is_hls: true,
                                        audio_url: None,
                                        subtitle_url: subtitle_url.clone(),
                                        subtitles: None,
                                    });
                                }
                                continue;
                            }
                        }
                    }
                }
                sources.push(StreamSource {
                    quality: "auto".to_string(),
                    server: "miruro".to_string(),
                    url: stream_url,
                    referer: referer.clone(),
                    origin: origin.clone(),
                    is_hls,
                    audio_url: None,
                    subtitle_url: subtitle_url.clone(),
                    subtitles: None,
                });
            }
            if !sources.is_empty() {
                break;
            }
        }
    }

    let selected = select_quality(&sources, quality);
    Ok(StreamResolution {
        ok: !sources.is_empty(),
        cloudflare_blocked: false,
        message: if sources.is_empty() {
            Some("No playable sources returned for the requested audio track.".to_string())
        } else {
            None
        },
        sources,
        selected,
        cli_command,
        skip_intervals: None,
    })
}
