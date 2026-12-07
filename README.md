# AniGruv

A Gruvbox-themed GUI for [`ani-cli`](https://github.com/pystardust/ani-cli) powered by a **Rust + Tauri v2** desktop core and a **React + TypeScript + Tailwind CSS** interface, targeting **Windows (`.exe` / `.msi`)**, **Linux (`.AppImage` / `.deb`)**, and browser preview.

## Features

- **Authentic Gruvbox Light & Dark Themes**: Official Gruvbox color tokens (`#282828` espresso dark and `#fbf1c7` warm parchment light) with instant switching and persistent preference.
- **Rust Core Backend (`src-tauri/`)**:
  - Implements `ani-cli` episode & stream resolution (`miruro.cx` + `.m3u8` HLS variant parsing), AniList GraphQL catalog & search, and AniSkip v2 intro/outro intervals.
  - Native Windows (`mpv.exe`, `vlc.exe`) and Linux (`mpv`, `vlc`) external player launching plus `yt-dlp` / `ffmpeg` episode downloads.
  - Persistent cross-platform watch history (`ani-cli -c` / `-D` parity).
- **Built-in Smooth Gruvbox Player**:
  - Custom HTML5 + `hls.js` player with quality switcher, Sub/Dub toggle, WebVTT subtitles, YouTube-style `-10s` / `+10s` seek buttons and double-click left/right video zones, AniSkip intro/outro timeline markers and one-click skip button, playback speed, Picture-in-Picture, and full keyboard shortcuts (`Space`, `J`/`L`, `ArrowLeft`/`ArrowRight`, `M`, `F`, `S`).
- **Airing Schedule & Countdowns**: Live episode release countdowns via AniList & AnimeSchedule.net.

## Quick Install

### Linux (Bash)
```bash
curl -fsSL https://raw.githubusercontent.com/marcogamer46/anigruv/main/install.sh | bash
```
Pass `--web` for web/local launcher mode or `--source` to build directly from source.

### Windows (PowerShell)
```powershell
irm https://raw.githubusercontent.com/marcogamer46/anigruv/main/install.ps1 | iex
```
Both scripts download the latest GitHub Release binary if published, or clone and build AniGruv locally with a Desktop / application launcher.

## Development

### Web / API Mode
```bash
npm install
npm run dev
```

### Desktop App (Windows `.exe` & Linux)
Prerequisites: [Rust](https://rustup.rs/), Node.js 22+, and on Linux: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`.

```bash
npm install
npx tauri dev
# Build Windows (.exe/.msi) or Linux (.AppImage/.deb) installers:
npx tauri build
```

Automated Windows and Linux builds are configured in `.github/workflows/build.yml`.
