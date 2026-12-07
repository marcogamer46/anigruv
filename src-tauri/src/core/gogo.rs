use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
use base64::{engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD}, Engine};
use hmac::{Hmac, Mac};
use regex::Regex;
use reqwest::Client;
use serde::Deserialize;
use sha2::Sha256;

use super::miruro::{parse_m3u8_variants, select_quality, SkipInterval, StreamResolution, StreamSource, SubtitleTrack};

type Aes256CbcDec = cbc::Decryptor<aes::Aes256>;
type HmacSha256 = Hmac<Sha256>;

const GOGO_BASE: &str = "https://gogoanimes.fi";
const MEGAPLAY_BASE: &str = "https://megaplay.buzz";
const SOURCE_ENC_KEY: &[u8] = b"i?LMTAx0Q6,:}50U";
const SOURCE_ENC_IV: &[u8] = b"W0;27ToaUpl_P%'c";
const CDN_TOKEN_SECRET: &[u8] = b"MpCdnT0k3n!9f2K#xQ7vL5mR8wN1pY4s";
const USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

#[derive(Debug, Deserialize)]
struct MegaPlayTrack {
    file: String,
    kind: Option<String>,
    label: Option<String>,
    default: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct MegaPlaySourceItem {
    file: Option<String>,
}

#[derive(Debug, Deserialize)]
struct MegaPlaySegment {
    start: f64,
    end: f64,
}

#[derive(Debug, Deserialize)]
struct MegaPlayResponse {
    enc: Option<String>,
    sources: Option<Vec<MegaPlaySourceItem>>,
    tracks: Option<Vec<MegaPlayTrack>>,
    intro: Option<MegaPlaySegment>,
    outro: Option<MegaPlaySegment>,
}

#[derive(Debug, Deserialize)]
struct DecryptedFile {
    file: String,
}

fn decrypt_enc(enc: &str) -> Result<String, String> {
    let mut b64 = enc.replace('-', "+").replace('_', "/");
    let rem = b64.len() % 4;
    if rem != 0 {
        b64.push_str(&"===="[rem..]);
    }
    let ciphertext = STANDARD.decode(b64.as_bytes()).map_err(|e| e.to_string())?;

    let mut key = [0u8; 32];
    let klen = SOURCE_ENC_KEY.len().min(32);
    key[..klen].copy_from_slice(&SOURCE_ENC_KEY[..klen]);

    let mut iv = [0u8; 16];
    let ilen = SOURCE_ENC_IV.len().min(16);
    iv[..ilen].copy_from_slice(&SOURCE_ENC_IV[..ilen]);

    let decryptor = Aes256CbcDec::new(&key.into(), &iv.into());
    let plain = decryptor
        .decrypt_padded_vec_mut::<Pkcs7>(&ciphertext)
        .map_err(|e| format!("AES decrypt failed: {:?}", e))?;
    let json_str = String::from_utf8(plain).map_err(|e| e.to_string())?;
    let parsed: DecryptedFile = serde_json::from_str(&json_str).map_err(|e| e.to_string())?;
    Ok(parsed.file)
}

fn sign_cdn_url(file_url: &str, mode: &str) -> String {
    let audio_type = if mode == "dub" { "dub" } else { "sub" };
    let mut signed = file_url.to_string();
    if signed.contains("/master.m3u8") && !signed.contains("t=") {
        let sep = if signed.contains('?') { '&' } else { '?' };
        signed.push_str(&format!("{}t={}", sep, audio_type));
    }
    let path_re = Regex::new(r"/([a-fA-F0-9]{32})/([a-fA-F0-9]{32})/").unwrap();
    if let Some(caps) = path_re.captures(&signed) {
        if !signed.contains("token=") {
            let path_key = format!(
                "{}/{}",
                caps[1].to_lowercase(),
                caps[2].to_lowercase()
            );
            let exp = chrono::Utc::now().timestamp() + 14400;
            let msg = format!("{}|{}", exp, path_key);
            if let Ok(mut mac) = HmacSha256::new_from_slice(CDN_TOKEN_SECRET) {
                mac.update(msg.as_bytes());
                let sig = mac.finalize().into_bytes();
                let token = format!(
                    "{}.{}",
                    URL_SAFE_NO_PAD.encode(msg.as_bytes()),
                    URL_SAFE_NO_PAD.encode(&sig)
                );
                let sep = if signed.contains('?') { '&' } else { '?' };
                signed.push_str(&format!("{}token={}", sep, urlencoding::encode(&token)));
            }
        }
    }
    signed
}

fn build_search_queries(title: &str, romaji: Option<&str>) -> Vec<String> {
    let mut queries = Vec::new();
    let clean = |s: &str| -> String {
        s.replace(['’', '\'', '`', ':', '-', '–', '—', '/', '!', '?', '.', ',', '(', ')'], " ")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    };

    let full = clean(title);
    if full.len() >= 2 {
        queries.push(full.clone());
    }
    if let Some(prefix) = title.split(':').next() {
        let cp = clean(prefix);
        if cp.len() >= 2 && !queries.contains(&cp) {
            queries.push(cp);
        }
    }
    let words: Vec<&str> = full.split_whitespace().collect();
    if words.len() > 2 {
        let two = words[..2].join(" ");
        if !queries.contains(&two) {
            queries.push(two);
        }
    }
    if words.len() > 1 && !queries.contains(&words[0].to_string()) {
        queries.push(words[0].to_string());
    }
    if let Some(r) = romaji {
        let cr = clean(r);
        if cr.len() >= 2 && !queries.contains(&cr) {
            queries.push(cr);
        }
    }
    queries
}

fn pick_best_slug(candidates: &[(String, String)], target_title: &str, mode: &str) -> Option<String> {
    if candidates.is_empty() {
        return None;
    }
    let normalize_tokens = |s: &str| -> Vec<String> {
        s.to_lowercase()
            .replace(['’', '\'', '`'], "")
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { ' ' })
            .collect::<String>()
            .split_whitespace()
            .filter(|w| !w.is_empty() && *w != "dub" && *w != "sub")
            .map(|w| w.to_string())
            .collect()
    };

    let target_tokens = normalize_tokens(target_title);
    let season_re = Regex::new(r"(?i)\b(season|part|2nd|3rd|4th|ii|iii)\b").unwrap();
    let mini_re = Regex::new(r"(?i)\b(mini|special|ova|recap)\b").unwrap();
    let target_has_season = season_re.is_match(target_title);
    let target_has_mini = mini_re.is_match(target_title);
    let want_dub = mode == "dub";

    let mut best_slug: Option<String> = None;
    let mut best_score = f64::NEG_INFINITY;

    for (slug, name) in candidates {
        let is_dub = slug.ends_with("-dub") || name.to_lowercase().contains("(dub)");
        if want_dub != is_dub {
            continue;
        }
        let cand_tokens = normalize_tokens(name);
        let overlap = target_tokens.iter().filter(|t| cand_tokens.contains(t)).count() as f64;
        let extra_penalty = (cand_tokens.len() as f64 - target_tokens.len() as f64).abs() * 0.4;
        let is_mini = mini_re.is_match(name) && !target_has_mini;
        let cand_has_season = season_re.is_match(name);
        let season_mismatch = if !target_has_season && cand_has_season { 3.0 } else { 0.0 };

        let score = overlap * 2.0 - extra_penalty - if is_mini { 5.0 } else { 0.0 } - season_mismatch;
        if score > best_score {
            best_score = score;
            best_slug = Some(slug.clone());
        }
    }

    best_slug
        .or_else(|| {
            candidates
                .iter()
                .find(|(s, _)| if want_dub { s.ends_with("-dub") } else { !s.ends_with("-dub") })
                .map(|(s, _)| s.clone())
        })
        .or_else(|| candidates.first().map(|(s, _)| s.clone()))
}

pub async fn resolve_gogo_stream(
    title: &str,
    romaji: Option<&str>,
    episode: &str,
    mode: &str,
    quality: &str,
) -> Result<Option<StreamResolution>, String> {
    let client = Client::builder()
        .user_agent(USER_AGENT)
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;

    let item_re = Regex::new(r#"href="/category/([^"]+)"[^>]*title="([^"]+)""#).unwrap();
    let want_dub = mode == "dub";
    let mut candidates: Vec<(String, String)> = Vec::new();

    for q in build_search_queries(title, romaji) {
        let url = format!("{}/search.html?keyword={}", GOGO_BASE, urlencoding::encode(&q));
        if let Ok(resp) = client.get(&url).send().await {
            if let Ok(html) = resp.text().await {
                for cap in item_re.captures_iter(&html) {
                    let slug = cap[1].to_string();
                    let name = cap[2].to_string();
                    if !candidates.iter().any(|(s, _)| s == &slug) {
                        candidates.push((slug, name));
                    }
                }
            }
        }
        if !candidates.is_empty() {
            break;
        }
    }

    let slug = match pick_best_slug(&candidates, title, mode) {
        Some(s) => s,
        None => return Ok(None),
    };

    let ep_url = format!("{}/{}-episode-{}", GOGO_BASE, slug, urlencoding::encode(episode));
    let ep_resp = client.get(&ep_url).send().await.map_err(|e| e.to_string())?;
    if !ep_resp.status().is_success() {
        return Ok(None);
    }
    let ep_html = ep_resp.text().await.map_err(|e| e.to_string())?;

    let vid_re = Regex::new(r#"(?:data-video|iframe[^>]+src)="(https?:[^"]+)""#).unwrap();
    let vid_url = match vid_re.captures(&ep_html).and_then(|c| c.get(1)) {
        Some(m) => m.as_str().to_string(),
        None => return Ok(None),
    };

    let ep_id_re = Regex::new(r"[?&]ep=(\d+)").unwrap();
    let ep_id = match ep_id_re.captures(&vid_url).and_then(|c| c.get(1)) {
        Some(m) => m.as_str().to_string(),
        None => return Ok(None),
    };

    let mp_embed = format!(
        "{}/stream/s-2/{}/{}?autostart=true",
        MEGAPLAY_BASE,
        ep_id,
        if want_dub { "dub" } else { "sub" }
    );
    let mp_html = client
        .get(&mp_embed)
        .header("Referer", "https://gogoanime.me.uk/")
        .send()
        .await
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;

    let data_id_re = Regex::new(r#"data-id="(\d+)""#).unwrap();
    let data_id = match data_id_re.captures(&mp_html).and_then(|c| c.get(1)) {
        Some(m) => m.as_str().to_string(),
        None => return Ok(None),
    };

    let src_url = format!("{}/stream/getSources?id={}", MEGAPLAY_BASE, data_id);
    let src_resp: MegaPlayResponse = client
        .get(&src_url)
        .header("Referer", &mp_embed)
        .header("X-Requested-With", "XMLHttpRequest")
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let raw_file = if let Some(list) = src_resp.sources {
        list.into_iter().find_map(|s| s.file).unwrap_or_default()
    } else {
        String::new()
    };

    let master_file = if !raw_file.is_empty() {
        raw_file
    } else if let Some(enc) = src_resp.enc {
        decrypt_enc(&enc)?
    } else {
        return Ok(None);
    };

    let signed_master = sign_cdn_url(&master_file, mode);
    let subtitles: Vec<SubtitleTrack> = src_resp
        .tracks
        .unwrap_or_default()
        .into_iter()
        .filter(|t| t.kind.as_deref() == Some("captions") && !t.file.is_empty())
        .map(|t| SubtitleTrack {
            label: t.label.unwrap_or_else(|| "Subtitles".to_string()),
            url: t.file,
            is_default: t.default.unwrap_or(false),
        })
        .collect();

    let default_sub = subtitles
        .iter()
        .find(|s| s.is_default)
        .or_else(|| subtitles.iter().find(|s| s.label.to_lowercase().contains("english")))
        .or_else(|| subtitles.first())
        .map(|s| s.url.clone());

    let mut skip_intervals = Vec::new();
    let ep_len = src_resp
        .outro
        .as_ref()
        .map(|o| o.end)
        .unwrap_or(1440.0);
    if let Some(intro) = src_resp.intro {
        if intro.end > intro.start {
            skip_intervals.push(SkipInterval {
                skip_type: "op".to_string(),
                start_time: intro.start,
                end_time: intro.end,
                episode_length: ep_len,
            });
        }
    }
    if let Some(outro) = src_resp.outro {
        if outro.end > outro.start {
            skip_intervals.push(SkipInterval {
                skip_type: "ed".to_string(),
                start_time: outro.start,
                end_time: outro.end,
                episode_length: outro.end,
            });
        }
    }

    let referer = format!("{}/", MEGAPLAY_BASE);
    let origin = MEGAPLAY_BASE.to_string();
    let mut sources: Vec<StreamSource> = Vec::new();

    if let Ok(m3u8_resp) = client
        .get(&signed_master)
        .header("Referer", &referer)
        .header("Origin", &origin)
        .send()
        .await
    {
        if m3u8_resp.status().is_success() {
            if let Ok(m3u8_text) = m3u8_resp.text().await {
                let token_query = signed_master.split_once('?').map(|(_, q)| q).unwrap_or("");
                for (q, mut variant_url) in parse_m3u8_variants(&m3u8_text, &signed_master) {
                    if !token_query.is_empty() && !variant_url.contains("token=") {
                        let sep = if variant_url.contains('?') { '&' } else { '?' };
                        variant_url.push_str(&format!("{}{}", sep, token_query));
                    }
                    sources.push(StreamSource {
                        quality: q,
                        server: "megaplay".to_string(),
                        url: variant_url,
                        referer: referer.clone(),
                        origin: origin.clone(),
                        is_hls: true,
                        audio_url: None,
                        subtitle_url: default_sub.clone(),
                        subtitles: Some(subtitles.clone()),
                    });
                }
            }
        }
    }

    if sources.is_empty() {
        sources.push(StreamSource {
            quality: "auto".to_string(),
            server: "megaplay".to_string(),
            url: signed_master,
            referer,
            origin,
            is_hls: true,
            audio_url: None,
            subtitle_url: default_sub,
            subtitles: Some(subtitles),
        });
    }

    let selected = select_quality(&sources, quality);
    Ok(Some(StreamResolution {
        ok: true,
        cloudflare_blocked: false,
        message: None,
        sources,
        selected,
        cli_command: String::new(),
        skip_intervals: if skip_intervals.is_empty() {
            None
        } else {
            Some(skip_intervals)
        },
    }))
}
