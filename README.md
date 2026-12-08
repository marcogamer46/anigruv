# AniGruv

A Gruvbox-themed anime web player featuring Light and Dark Gruvbox palettes, Smart Search, a custom HLS player with YouTube-style `-10s`/`+10s` seek controls, AniSkip intro/outro skipping, shadow-only subtitles, watch history, and airing schedules.

Live site (GitHub Pages): **https://marcogamer46.github.io/anigruv/**

## Features

- **Authentic Gruvbox Light & Dark Themes**: Official Gruvbox color tokens (`#282828` dark and `#fbf1c7` light) with instant toggle and persistent preference.
- **Smart Search**:
  - Understands common anime abbreviations & aliases (`jjk`, `aot`, `csm`, `opm`, `fmab`, `konosuba`, `rezero`, `hxh`, etc.).
  - Supports inline filters such as release year (`2023`), format (`movie`, `ova`, `ona`, `special`), and `genre:action`.
  - Typo-tolerant fuzzy re-ranking (`friren` finds *Frieren: Beyond Journey's End*) plus live debounced suggestions and quick genre/format filter chips.
- **Smooth Gruvbox Web Player**:
  - Custom HTML5 + `hls.js` player with quality selector, Sub/Dub toggle, WebVTT shadow-only subtitles that shift smoothly with the control bar, `-10s` / `+10s` seek buttons and double-click skip zones, AniSkip intro/outro markers, playback speed, Picture-in-Picture, and keyboard shortcuts (`Space`, `J`/`L`, `ArrowLeft`/`ArrowRight`, `M`, `F`, `S`).
- **Discover Pagination & Countdowns**: Browse full AniList catalogs across numbered pages (`1 2 3 ...`) with Previous/Next controls, plus live airing countdowns and persistent watch history.
- **Unobtrusive Side-Rail Adsterra Placements**: Clean, dismissible Gruvbox partner cards powered by Adsterra Smartlink (plus optional Adsterra banner keys) positioned quietly on the left/right side rails in Discover and under the Episodes sidebar beside the player—never overlaid on video or distracting watchers.

## GitHub Pages (`github.io`) & Adsterra Setup

Automated deployment to `https://marcogamer46.github.io/anigruv/` is configured in `.github/workflows/pages.yml`.

### 1. Adsterra Configuration on GitHub Pages
AniGruv uses the configured Adsterra Smartlink out of the box. In your GitHub repository (**Settings -> Secrets and variables -> Actions -> Variables**), you can optionally customize or add banner keys:
- `VITE_ADSTERRA_SMARTLINK`: Override the default Adsterra Smartlink URL
- `VITE_ADSTERRA_LEFT_KEY`: Optional 160x600 Adsterra banner key for the Discover left side rail
- `VITE_ADSTERRA_RIGHT_KEY`: Optional 160x600 Adsterra banner key for the Discover right side rail
- `VITE_ADSTERRA_PLAYER_KEY`: Optional 300x250 Adsterra banner key below the player Episodes sidebar
- `VITE_ADSTERRA_CATALOG_KEY`: Optional 728x90 Adsterra banner key for the mobile/tablet Discover footer fallback
- `VITE_ADSTERRA_SCRIPT_HOST`: Optional custom Adsterra script host (defaults to `https://www.highperformanceformat.com`)

### 2. Streaming on Static `github.io` vs. Self-Hosted Express Proxy
Static GitHub Pages directly fetches AniList (catalog, Smart Search, trailers, airing schedules), AniSkip, and built-in multi-mirror episode streams (`VidNest`, `VidSrc`, `VidRock`, `VidZee` via AniList & AniZip mappings), while saving watch history in `localStorage`. For native HLS `.m3u8` + WebVTT shadow subtitles + AniSkip playback, run the AniGruv Express server (`npm start`) anywhere and set either:
- Repository variable `VITE_API_BASE` to your server URL, **or**
- **Settings -> Stream Proxy Server URL** inside the web app.

## Local Development

```bash
npm install
npm run dev
```

Runs the full Express + Vite server on `http://localhost:3000`.
