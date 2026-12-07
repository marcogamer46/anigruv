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
- **Airing Schedule & Watch History**: Live AniList release countdowns and persistent continue-watching state.
- **Unobtrusive Google AdSense Placements**: Quiet responsive placements strictly below the Discover catalog grid and below the player card—never overlaid on video, modals, or search.

## GitHub Pages (`github.io`) & Google AdSense Setup

Automated deployment to `https://marcogamer46.github.io/anigruv/` is configured in `.github/workflows/pages.yml`.

### 1. Activate Google AdSense on GitHub Pages
In your GitHub repository (**Settings -> Secrets and variables -> Actions -> Variables**), add:
- `VITE_ADSENSE_CLIENT`: Your AdSense publisher ID (e.g. `ca-pub-1234567890123456`)
- `VITE_ADSENSE_CATALOG_SLOT`: Ad unit slot ID for the Discover catalog footer
- `VITE_ADSENSE_PLAYER_SLOT`: Ad unit slot ID for the below-player slot

Also update `public/ads.txt` with your publisher ID so AdSense can verify ownership at `https://marcogamer46.github.io/anigruv/ads.txt` (or root domain `ads.txt` if mapped to a custom domain). When these variables are unset, no empty ad boxes or fake placeholders are rendered.

### 2. Optional Stream Proxy for Static `github.io`
Static GitHub Pages directly fetches AniList (catalog, Smart Search, trailers, airing schedule) and AniSkip over CORS and persists watch history in `localStorage`. For full HLS episode streaming on `github.io`, run the AniGruv Express server (`npm start`) anywhere and set either:
- Repository variable `VITE_API_BASE` to your server URL, **or**
- **Settings -> Stream Proxy Server URL** inside the web app.

## Local Development

```bash
npm install
npm run dev
```

Runs the full Express + Vite server on `http://localhost:3000`.
