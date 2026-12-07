use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
use base64::{engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD}, Engine};
use hmac::{Hmac, Mac};
use regex::Regex;
use reqwest::Client;
use serde::Deserialize;
use sha2::Sha256;

use super::miruro::{StreamResolution, StreamSource};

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
struct MegaPlayResponse {
    enc: Option<String>,
    sources: Option<Vec<MegaPlaySourceItem>>,
    tracks: Option<Vec<MegaPlayTrack>>,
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
            let exp = chrono::Utc::now().timestamp() + 90;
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

    if candidates.is_empty() {
        return Ok(None);
    }

    let picked = candidates
        .iter()
        .find(|(slug, name)| {
            let is_dub = slug.ends_with("-dub") || name.to_lowercase().contains("(dub)");
            want_dub == is_dub && !name.to_lowercase().contains("mini")
        })
        .or_else(|| candidates.first())
        .map(|(s, _)| s.clone());

    let slug = match picked {
        Some(s) => s,
        None => return Ok(None),
    };

    let ep_url = format!("{}/{}-episode-{}", GOGO_BASE, slug, urlencoding::encode(episode));
    let ep_html = client
        .get(&ep_url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;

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

    let signed = sign_cdn_url(&master_file, mode);
    let default_sub = src_resp.tracks.and_then(|tracks| {
        tracks
            .into_iter()
            .filter(|t| t.kind.as_deref() == Some("captions"))
            .find(|t| t.default == Some(true) || t.label.as_deref() == Some("English"))
            .map(|t| t.file)
    });

    let source = StreamSource {
        quality: if quality == "best" {
            "1080p".to_string()
        } else {
            quality.to_string()
        },
        server: "megaplay".to_string(),
        url: signed,
        referer: format!("{}/", MEGAPLAY_BASE),
        origin: MEGAPLAY_BASE.to_string(),
        is_hls: true,
        audio_url: None,
        subtitle_url: default_sub,
    };

    Ok(Some(StreamResolution {
        ok: true,
        cloudflare_blocked: false,
        message: None,
        sources: vec![source.clone()],
        selected: Some(source),
        cli_command: String::new(),
    }))
}
