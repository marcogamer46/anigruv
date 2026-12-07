use reqwest::Client;
use std::collections::HashMap;
use std::sync::OnceLock;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

use super::miruro::resolve_playlist_url;

const USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const MEGAPLAY_BASE: &str = "https://megaplay.buzz";

static PROXY_BASE_URL: OnceLock<String> = OnceLock::new();

pub async fn ensure_proxy_started() -> Result<String, String> {
    if let Some(existing) = PROXY_BASE_URL.get() {
        return Ok(existing.clone());
    }

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("Failed to bind local HLS proxy: {}", e))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read proxy port: {}", e))?
        .port();
    let base_url = format!("http://127.0.0.1:{}/hls-proxy", port);
    let _ = PROXY_BASE_URL.set(base_url.clone());

    let client = Client::builder()
        .user_agent(USER_AGENT)
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;

    tauri::async_runtime::spawn(async move {
        loop {
            if let Ok((stream, _)) = listener.accept().await {
                let c = client.clone();
                let b = base_url.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = handle_connection(stream, c, b).await;
                });
            }
        }
    });

    Ok(PROXY_BASE_URL.get().cloned().unwrap_or_default())
}

fn parse_query_params(raw_query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in raw_query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = match pair.split_once('=') {
            Some((k, v)) => (k, v),
            None => (pair, ""),
        };
        let dec_k = urlencoding::decode(&k.replace('+', " "))
            .map(|s| s.into_owned())
            .unwrap_or_else(|_| k.to_string());
        let dec_v = urlencoding::decode(&v.replace('+', " "))
            .map(|s| s.into_owned())
            .unwrap_or_else(|_| v.to_string());
        map.insert(dec_k, dec_v);
    }
    map
}

fn build_proxy_url(proxy_base: &str, target: &str, referer: &str, origin: &str) -> String {
    let mut out = format!("{}?url={}", proxy_base, urlencoding::encode(target));
    if !referer.is_empty() {
        out.push_str(&format!("&referer={}", urlencoding::encode(referer)));
    }
    if !origin.is_empty() {
        out.push_str(&format!("&origin={}", urlencoding::encode(origin)));
    }
    out
}

fn rewrite_m3u8(text: &str, target: &str, proxy_base: &str, referer: &str, origin: &str) -> String {
    let token_params = target
        .split_once('?')
        .map(|(_, q)| q)
        .unwrap_or("");
    let uri_re = regex::Regex::new(r#"URI="([^"]+)""#).unwrap();

    text.replace('\r', "")
        .split('\n')
        .map(|line| {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                return line.to_string();
            }
            if trimmed.starts_with('#') {
                return uri_re
                    .replace_all(line, |caps: &regex::Captures| {
                        let mut abs = resolve_playlist_url(&caps[1], target);
                        if !token_params.is_empty()
                            && !abs.contains("token=")
                            && abs.contains(".m3u8")
                        {
                            let sep = if abs.contains('?') { '&' } else { '?' };
                            abs.push_str(&format!("{}{}", sep, token_params));
                        }
                        format!("URI=\"{}\"", build_proxy_url(proxy_base, &abs, referer, origin))
                    })
                    .to_string();
            }
            let mut abs = resolve_playlist_url(trimmed, target);
            if !token_params.is_empty() && !abs.contains("token=") && abs.contains(".m3u8") {
                let sep = if abs.contains('?') { '&' } else { '?' };
                abs.push_str(&format!("{}{}", sep, token_params));
            }
            build_proxy_url(proxy_base, &abs, referer, origin)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

async fn write_response(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
) -> Result<(), std::io::Error> {
    let header = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, OPTIONS\r\nConnection: close\r\n\r\n",
        status,
        reason,
        content_type,
        body.len()
    );
    stream.write_all(header.as_bytes()).await?;
    stream.write_all(body).await?;
    stream.flush().await
}

async fn handle_connection(
    stream: TcpStream,
    client: Client,
    proxy_base: String,
) -> Result<(), String> {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    reader
        .read_line(&mut request_line)
        .await
        .map_err(|e| e.to_string())?;

    // Drain remaining headers
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line).await.map_err(|e| e.to_string())?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
    }

    let mut stream = reader.into_inner();
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_path = parts.next().unwrap_or("/");

    if method == "OPTIONS" {
        let _ = write_response(&mut stream, 204, "No Content", "text/plain", b"").await;
        return Ok(());
    }

    let query_str = raw_path.split_once('?').map(|(_, q)| q).unwrap_or("");
    let params = parse_query_params(query_str);
    let target = params.get("url").cloned().unwrap_or_default();
    let referer = params.get("referer").cloned().unwrap_or_default();
    let origin = params.get("origin").cloned().unwrap_or_default();

    if !target.starts_with("http://") && !target.starts_with("https://") {
        let _ = write_response(&mut stream, 400, "Bad Request", "text/plain", b"Invalid URL").await;
        return Ok(());
    }

    let mut req = client.get(&target);
    let eff_referer = if !referer.is_empty() {
        referer.clone()
    } else if target.contains(".vtt") {
        format!("{}/", MEGAPLAY_BASE)
    } else {
        String::new()
    };
    let eff_origin = if !origin.is_empty() {
        origin.clone()
    } else if target.contains(".vtt") {
        MEGAPLAY_BASE.to_string()
    } else {
        String::new()
    };

    if !eff_referer.is_empty() {
        req = req.header("Referer", &eff_referer);
    }
    if !eff_origin.is_empty() {
        req = req.header("Origin", &eff_origin);
    }

    match req.send().await {
        Ok(upstream) => {
            let status = upstream.status().as_u16();
            let reason = upstream.status().canonical_reason().unwrap_or("OK");
            let mut content_type = upstream
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("application/octet-stream")
                .to_string();

            if target.contains(".vtt") {
                let text = upstream.text().await.unwrap_or_default();
                let _ = write_response(
                    &mut stream,
                    status,
                    reason,
                    "text/vtt; charset=utf-8",
                    text.as_bytes(),
                )
                .await;
            } else if target.contains(".m3u8") || content_type.contains("mpegurl") {
                let text = upstream.text().await.unwrap_or_default();
                let rewritten = rewrite_m3u8(&text, &target, &proxy_base, &eff_referer, &eff_origin);
                let _ = write_response(
                    &mut stream,
                    status,
                    reason,
                    "application/vnd.apple.mpegurl",
                    rewritten.as_bytes(),
                )
                .await;
            } else {
                if target.contains("seg-") || content_type.starts_with("text/plain") {
                    content_type = "video/mp2t".to_string();
                }
                let bytes = upstream.bytes().await.unwrap_or_default();
                let _ = write_response(&mut stream, status, reason, &content_type, &bytes).await;
            }
        }
        Err(err) => {
            let msg = err.to_string();
            let _ = write_response(
                &mut stream,
                502,
                "Bad Gateway",
                "text/plain",
                msg.as_bytes(),
            )
            .await;
        }
    }

    Ok(())
}
