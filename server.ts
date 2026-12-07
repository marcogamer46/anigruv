import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HISTORY_FILE = path.resolve(__dirname, '.anigruv-history.json');
const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const ANISKIP_ENDPOINT = 'https://api.aniskip.com/v2/skip-times';
const ANIMESCHEDULE_ENDPOINT = 'https://animeschedule.net/api/v3/anime';
const MIRURO_BASE = 'https://miruro.cx';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

interface AniListMedia {
  id: number;
  idMal: number | null;
  title: { english: string | null; romaji: string; native?: string | null };
  coverImage: { extraLarge?: string; large?: string };
  bannerImage: string | null;
  description: string | null;
  episodes: number | null;
  duration: number | null;
  status: string;
  seasonYear: number | null;
  season: string | null;
  format: string | null;
  averageScore: number | null;
  genres: string[];
  nextAiringEpisode: { episode: number; timeUntilAiring: number; airingAt: number } | null;
  trailer: { id: string; site: string; thumbnail: string } | null;
}

function stripHtml(raw: string | null): string {
  if (!raw) return 'No synopsis available.';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#039;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function mapAniListMedia(m: AniListMedia) {
  const displayTitle = m.title.english || m.title.romaji;
  const trailerUrl =
    m.trailer && m.trailer.site === 'youtube'
      ? `https://www.youtube-nocookie.com/embed/${m.trailer.id}?autoplay=1&rel=0`
      : null;

  return {
    id: m.id,
    malId: m.idMal,
    title: m.title,
    displayTitle,
    coverImage: m.coverImage?.extraLarge || m.coverImage?.large || '',
    bannerImage: m.bannerImage || null,
    description: stripHtml(m.description),
    episodes: m.episodes,
    duration: m.duration,
    status: m.status,
    seasonYear: m.seasonYear,
    season: m.season,
    format: m.format,
    averageScore: m.averageScore,
    genres: Array.isArray(m.genres) ? m.genres.slice(0, 4) : [],
    nextAiringEpisode: m.nextAiringEpisode,
    trailerUrl,
    trailerThumbnail: m.trailer?.thumbnail || null,
  };
}

async function queryAniList(query: string, variables: Record<string, unknown>) {
  const response = await fetch(ANILIST_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) {
    throw new Error(`AniList API returned HTTP ${response.status}`);
  }
  const json = (await response.json()) as { data?: unknown; errors?: Array<{ message: string }> };
  if (json.errors?.length) {
    throw new Error(json.errors[0].message);
  }
  return json.data;
}

function readHistory(): unknown[] {
  try {
    if (!fs.existsSync(HISTORY_FILE)) return [];
    const raw = fs.readFileSync(HISTORY_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeHistory(entries: unknown[]) {
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(entries, null, 2), 'utf-8');
}

function resolvePlaylistUrl(entry: string, masterUrl: string): string {
  const trimmed = entry.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  const cleanMaster = masterUrl.split('?')[0];
  try {
    const parsed = new URL(cleanMaster);
    if (trimmed.startsWith('/')) return `${parsed.origin}${trimmed}`;
    return `${cleanMaster.substring(0, cleanMaster.lastIndexOf('/') + 1)}${trimmed}`;
  } catch {
    return trimmed;
  }
}

async function tryMiruroResolve(miruroSlug: string, episode: string, mode: string) {
  const url = `${MIRURO_BASE}/watch/${encodeURIComponent(miruroSlug)}/x?ep=${encodeURIComponent(episode)}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
    signal: AbortSignal.timeout(8000),
  });
  const html = await res.text();
  if (html.includes('<title>Just a moment') || res.status === 403) {
    return { cloudflareBlocked: true as const, sources: [] };
  }
  if (!res.ok) {
    return { cloudflareBlocked: false as const, sources: [] };
  }

  const trackMatch = html.match(/tracks:\[(.*?)\],config:/s);
  if (!trackMatch) {
    return { cloudflareBlocked: false as const, sources: [] };
  }

  const wanted = mode === 'dub' ? ['dub'] : ['ssub', 'sub'];
  const sources: Array<{
    quality: string;
    server: string;
    url: string;
    referer: string;
    origin: string;
    isHls: boolean;
    subtitleUrl?: string;
  }> = [];

  for (const kind of wanted) {
    const kindIdx = trackMatch[1].indexOf(`{track:"${kind}"`);
    if (kindIdx === -1) continue;
    const slice = trackMatch[1].slice(kindIdx, kindIdx + 6000);
    const urlMatches = [...slice.matchAll(/url:"(https?:[^"]+)"/g)];
    const refMatch = slice.match(/Referer:"([^"]+)"/);
    const origMatch = slice.match(/Origin:"([^"]+)"/);
    const subMatch = slice.match(/file:"(https?:[^"]+\.vtt[^"]*)"/);
    const referer = refMatch?.[1] || MIRURO_BASE;
    const origin = origMatch?.[1] || MIRURO_BASE;

    for (const m of urlMatches) {
      const streamUrl = m[1];
      const isHls = streamUrl.includes('.m3u8');
      if (isHls) {
        try {
          const m3u8Res = await fetch(streamUrl, {
            headers: { 'User-Agent': USER_AGENT, Referer: referer, Origin: origin },
            signal: AbortSignal.timeout(6000),
          });
          if (m3u8Res.ok) {
            const text = await m3u8Res.text();
            const lines = text.replace(/\r/g, '').split('\n');
            let added = false;
            for (let i = 0; i < lines.length; i++) {
              if (lines[i].startsWith('#EXT-X-STREAM-INF:') && lines[i + 1] && !lines[i + 1].startsWith('#')) {
                const resM = lines[i].match(/RESOLUTION=\d+x(\d+)/);
                const quality = resM ? `${resM[1]}p` : 'auto';
                sources.push({
                  quality,
                  server: 'miruro',
                  url: resolvePlaylistUrl(lines[i + 1], streamUrl),
                  referer,
                  origin,
                  isHls: true,
                  subtitleUrl: subMatch?.[1],
                });
                added = true;
              }
            }
            if (added) continue;
          }
        } catch {
          // fallback to master url
        }
      }
      sources.push({
        quality: 'auto',
        server: 'miruro',
        url: streamUrl,
        referer,
        origin,
        isHls,
        subtitleUrl: subMatch?.[1],
      });
    }
    if (sources.length > 0) break;
  }

  return { cloudflareBlocked: false as const, sources };
}

async function startServer() {
  const app = express();
  app.use(express.json());

  const MEDIA_FIELDS = `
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
  `;

  app.get('/api/catalog', async (req, res) => {
    try {
      const tab = String(req.query.tab || 'trending');
      const page = Math.max(1, Number(req.query.page || 1));
      const sort =
        tab === 'popular'
          ? ['POPULARITY_DESC']
          : tab === 'airing'
            ? ['TRENDING_DESC', 'POPULARITY_DESC']
            : ['TRENDING_DESC'];
      const statusFilter = tab === 'airing' ? ', status: RELEASING' : '';

      const query = `
        query ($page: Int, $sort: [MediaSort]) {
          Page(page: $page, perPage: 24) {
            media(type: ANIME, sort: $sort, isAdult: false${statusFilter}) {
              ${MEDIA_FIELDS}
            }
          }
        }
      `;
      const data = (await queryAniList(query, { page, sort })) as { Page: { media: AniListMedia[] } };
      res.json({ items: data.Page.media.map(mapAniListMedia) });
    } catch (err) {
      res.status(502).json({ error: (err as Error).message, items: [] });
    }
  });

  app.get('/api/search', async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      if (!q) return res.json({ items: [] });

      const query = `
        query ($search: String) {
          Page(page: 1, perPage: 24) {
            media(search: $search, type: ANIME, isAdult: false, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
              ${MEDIA_FIELDS}
            }
          }
        }
      `;
      const data = (await queryAniList(query, { search: q })) as { Page: { media: AniListMedia[] } };
      res.json({ items: data.Page.media.map(mapAniListMedia) });
    } catch (err) {
      res.status(502).json({ error: (err as Error).message, items: [] });
    }
  });

  app.get('/api/anime/:id', async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid AniList ID' });

      const query = `
        query ($id: Int) {
          Media(id: $id, type: ANIME) {
            ${MEDIA_FIELDS}
          }
        }
      `;
      const data = (await queryAniList(query, { id })) as { Media: AniListMedia };
      const anime = mapAniListMedia(data.Media);
      const airedCount = anime.nextAiringEpisode
        ? Math.max(1, anime.nextAiringEpisode.episode - 1)
        : anime.episodes || 12;
      const episodeNumbers = Array.from({ length: Math.min(airedCount, 2000) }, (_, idx) => idx + 1);
      res.json({ anime, episodeNumbers });
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  });

  app.get('/api/stream', async (req, res) => {
    const title = String(req.query.title || 'Anime');
    const ep = String(req.query.ep || '1');
    const mode = String(req.query.mode || 'sub');
    const quality = String(req.query.quality || 'best');
    const miruroSlug = String(req.query.miruroId || '');

    const modeFlag = mode === 'dub' ? ' --dub' : '';
    const qFlag = quality !== 'best' ? ` -q ${quality}` : '';
    const cliCommand = `ani-cli${modeFlag}${qFlag} -e ${ep} "${title.replace(/"/g, '\\"')}"`;

    if (miruroSlug) {
      try {
        const result = await tryMiruroResolve(miruroSlug, ep, mode);
        if (result.sources.length > 0) {
          return res.json({
            ok: true,
            sources: result.sources,
            selected: result.sources[0],
            cliCommand,
          });
        }
        if (result.cloudflareBlocked) {
          return res.json({
            ok: false,
            cloudflareBlocked: true,
            message:
              'Upstream Miruro stream endpoint challenged this server IP via Cloudflare. Use the native Windows/Linux Rust desktop app, paste a direct HLS/MP4 URL below, or preview the official trailer.',
            sources: [],
            selected: null,
            cliCommand,
          });
        }
      } catch {
        // fall through to structured response
      }
    }

    // Attempt quick Miruro search by title if no slug was provided
    try {
      const searchRes = await fetch(`${MIRURO_BASE}/search?q=${encodeURIComponent(title)}`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(5000),
      });
      const searchHtml = await searchRes.text();
      if (searchHtml.includes('<title>Just a moment') || searchRes.status === 403) {
        return res.json({
          ok: false,
          cloudflareBlocked: true,
          message:
            'Miruro requires residential TLS/Cloudflare clearance from your local machine. Run the Rust desktop build (.exe / Linux) or launch via mpv/ani-cli, or load a direct stream URL or official trailer in the built-in player.',
          sources: [],
          selected: null,
          cliCommand,
        });
      }
      const slugMatch = searchHtml.match(/\{id:"([^"]+)"/);
      if (slugMatch?.[1]) {
        const result = await tryMiruroResolve(slugMatch[1], ep, mode);
        if (result.sources.length > 0) {
          return res.json({
            ok: true,
            sources: result.sources,
            selected: result.sources[0],
            cliCommand,
          });
        }
      }
    } catch {
      // handled below
    }

    res.json({
      ok: false,
      cloudflareBlocked: false,
      message:
        'No direct stream link could be extracted from this cloud session. You can preview the official trailer, paste any .m3u8/.mp4 URL, or launch in mpv with the Rust desktop core.',
      sources: [],
      selected: null,
      cliCommand,
    });
  });

  app.get('/api/hls-proxy', async (req, res) => {
    const target = String(req.query.url || '');
    const referer = String(req.query.referer || '');
    const origin = String(req.query.origin || '');
    if (!target.startsWith('http://') && !target.startsWith('https://')) {
      return res.status(400).send('Invalid URL');
    }

    try {
      const headers: Record<string, string> = { 'User-Agent': USER_AGENT };
      if (referer) headers.Referer = referer;
      if (origin) headers.Origin = origin;

      const upstream = await fetch(target, { headers, signal: AbortSignal.timeout(15000) });
      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Access-Control-Allow-Origin', '*');

      if (target.includes('.m3u8') || contentType.includes('mpegurl')) {
        const text = await upstream.text();
        const rewritten = text
          .split('\n')
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) return line;
            const abs = resolvePlaylistUrl(trimmed, target);
            const params = new URLSearchParams({ url: abs });
            if (referer) params.set('referer', referer);
            if (origin) params.set('origin', origin);
            return `/api/hls-proxy?${params.toString()}`;
          })
          .join('\n');
        return res.send(rewritten);
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      return res.send(buf);
    } catch (err) {
      return res.status(502).send((err as Error).message);
    }
  });

  app.get('/api/aniskip/:malId/:ep', async (req, res) => {
    try {
      const malId = Number(req.params.malId);
      const ep = Number(req.params.ep);
      if (!Number.isFinite(malId) || !Number.isFinite(ep)) {
        return res.json({ found: false, results: [] });
      }
      const upstream = await fetch(
        `${ANISKIP_ENDPOINT}/${malId}/${ep}?types=op&types=ed&types=recap&episodeLength=1440`,
        { signal: AbortSignal.timeout(6000) }
      );
      if (!upstream.ok) return res.json({ found: false, results: [] });
      const data = await upstream.json();
      return res.json(data);
    } catch {
      return res.json({ found: false, results: [] });
    }
  });

  app.get('/api/schedule', async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      const url = q ? `${ANIMESCHEDULE_ENDPOINT}?q=${encodeURIComponent(q)}` : `${ANIMESCHEDULE_ENDPOINT}?page=1`;
      const upstream = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(8000),
      });
      if (!upstream.ok) return res.json({ items: [] });
      const data = (await upstream.json()) as {
        anime?: Array<{
          id: string;
          title: string;
          route: string;
          status: string;
          year?: number;
          subTime?: string;
          dubTime?: string;
          episodeNumber?: number;
          delayedText?: string;
        }>;
      };
      const items = (data.anime || []).slice(0, 24).map((a) => ({
        id: a.id,
        title: a.title,
        route: a.route,
        status: a.status,
        year: a.year ?? null,
        nextSubEpisode: a.episodeNumber,
        nextSubTime: a.subTime,
        nextDubTime: a.dubTime,
      }));
      return res.json({ items });
    } catch {
      return res.json({ items: [] });
    }
  });

  app.get('/api/history', (_req, res) => {
    res.json({ items: readHistory() });
  });

  app.post('/api/history', (req, res) => {
    const entry = req.body as { anilistId?: number };
    if (!entry || typeof entry.anilistId !== 'number') {
      return res.status(400).json({ error: 'Invalid history payload' });
    }
    const existing = readHistory().filter((item) => (item as { anilistId?: number }).anilistId !== entry.anilistId);
    const updated = [entry, ...existing].slice(0, 100);
    writeHistory(updated);
    return res.json({ items: updated });
  });

  app.delete('/api/history/:id?', (req, res) => {
    const idParam = req.params.id;
    if (!idParam) {
      writeHistory([]);
      return res.json({ items: [] });
    }
    const targetId = Number(idParam);
    const updated = readHistory().filter((item) => (item as { anilistId?: number }).anilistId !== targetId);
    writeHistory(updated);
    return res.json({ items: updated });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AniGruv server running on http://localhost:${PORT}`);
  });
}

startServer();
