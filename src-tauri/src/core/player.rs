use serde::Serialize;
use std::process::Command;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedTools {
    pub platform: String,
    pub has_mpv: bool,
    pub has_vlc: bool,
    pub has_yt_dlp: bool,
    pub has_ffmpeg: bool,
}

fn command_exists(bin: &str) -> bool {
    #[cfg(target_os = "windows")]
    let probe = Command::new("where").arg(bin).output();
    #[cfg(not(target_os = "windows"))]
    let probe = Command::new("which").arg(bin).output();

    matches!(probe, Ok(out) if out.status.success())
}

pub fn detect_tools() -> DetectedTools {
    #[cfg(target_os = "windows")]
    let (mpv_bin, vlc_bin, platform) = ("mpv.exe", "vlc.exe", "windows");
    #[cfg(target_os = "linux")]
    let (mpv_bin, vlc_bin, platform) = ("mpv", "vlc", "linux");
    #[cfg(target_os = "macos")]
    let (mpv_bin, vlc_bin, platform) = ("mpv", "vlc", "macos");

    DetectedTools {
        platform: platform.to_string(),
        has_mpv: command_exists(mpv_bin) || command_exists("mpv"),
        has_vlc: command_exists(vlc_bin) || command_exists("vlc"),
        has_yt_dlp: command_exists("yt-dlp"),
        has_ffmpeg: command_exists("ffmpeg"),
    }
}

pub fn launch_player(
    player_kind: &str,
    title: &str,
    episode: u32,
    stream_url: &str,
    referer: &str,
    origin: &str,
    subtitle_url: Option<&str>,
    audio_url: Option<&str>,
    extra_flags: Option<&str>,
) -> Result<String, String> {
    let media_title = format!("{} Episode {}", title, episode);

    if player_kind == "vlc" {
        #[cfg(target_os = "windows")]
        let vlc_cmd = if command_exists("vlc.exe") { "vlc.exe" } else { "vlc" };
        #[cfg(not(target_os = "windows"))]
        let vlc_cmd = "vlc";

        let mut cmd = Command::new(vlc_cmd);
        if !referer.is_empty() {
            cmd.arg(format!("--http-referrer={}", referer));
        }
        cmd.arg("--play-and-exit")
            .arg(format!("--meta-title={}", media_title))
            .arg(stream_url);
        if let Some(sub) = subtitle_url {
            if !sub.is_empty() {
                cmd.arg(format!(":input-slave={}", sub));
            }
        }
        cmd.spawn()
            .map_err(|e| format!("Failed to launch VLC ({}): {}", vlc_cmd, e))?;
        return Ok(format!("Launched VLC for {}", media_title));
    }

    #[cfg(target_os = "windows")]
    let mpv_cmd = if command_exists("mpv.exe") { "mpv.exe" } else { "mpv" };
    #[cfg(not(target_os = "windows"))]
    let mpv_cmd = "mpv";

    let mut cmd = Command::new(mpv_cmd);
    if !referer.is_empty() {
        cmd.arg(format!("--referrer={}", referer));
    }
    if !origin.is_empty() {
        cmd.arg(format!("--http-header-fields=Origin: {}", origin));
    }
    if let Some(aud) = audio_url {
        if !aud.is_empty() {
            cmd.arg(format!("--audio-file={}", aud));
        }
    }
    if let Some(sub) = subtitle_url {
        if !sub.is_empty() {
            cmd.arg(format!("--sub-file={}", sub));
        }
    }
    if let Some(flags) = extra_flags {
        for flag in flags.split_whitespace() {
            cmd.arg(flag);
        }
    }
    cmd.arg(format!("--force-media-title={}", media_title))
        .arg(stream_url);

    cmd.spawn()
        .map_err(|e| format!("Failed to launch mpv ({}): {}", mpv_cmd, e))?;

    Ok(format!("Launched mpv for {}", media_title))
}

pub fn download_episode(
    title: &str,
    episode: u32,
    stream_url: &str,
    referer: &str,
    origin: &str,
    download_dir: &str,
) -> Result<String, String> {
    let safe_name: String = format!("{} Episode {}", title, episode)
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            _ => c,
        })
        .collect();

    let target_dir = if download_dir.trim().is_empty() {
        dirs::download_dir()
            .unwrap_or_else(|| std::path::PathBuf::from("."))
            .to_string_lossy()
            .to_string()
    } else {
        download_dir.to_string()
    };

    if command_exists("yt-dlp") {
        let mut cmd = Command::new("yt-dlp");
        if !referer.is_empty() {
            cmd.arg("--referer").arg(referer);
        }
        if !origin.is_empty() {
            cmd.arg("--add-header").arg(format!("Origin: {}", origin));
        }
        cmd.arg(stream_url)
            .arg("-N")
            .arg("8")
            .arg("-P")
            .arg(&target_dir)
            .arg("-o")
            .arg(format!("{}.mp4", safe_name));
        cmd.spawn()
            .map_err(|e| format!("Failed to start yt-dlp download: {}", e))?;
        return Ok(format!("Downloading '{}' via yt-dlp into {}", safe_name, target_dir));
    }

    if command_exists("ffmpeg") {
        let output_path = std::path::Path::new(&target_dir).join(format!("{}.mp4", safe_name));
        let mut cmd = Command::new("ffmpeg");
        if !referer.is_empty() {
            cmd.arg("-referer").arg(referer);
        }
        cmd.arg("-i")
            .arg(stream_url)
            .arg("-c")
            .arg("copy")
            .arg(output_path.to_string_lossy().to_string());
        cmd.spawn()
            .map_err(|e| format!("Failed to start ffmpeg download: {}", e))?;
        return Ok(format!("Downloading '{}' via ffmpeg into {}", safe_name, target_dir));
    }

    Err("Neither yt-dlp nor ffmpeg was found in PATH.".to_string())
}
