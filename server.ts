import 'dotenv/config';
import { spawn, spawnSync } from 'child_process';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import {
  isSafeExternalHttpUrl,
  parseSmartSearchQuery,
  rankAnimeSearchResults,
  sortAnimeSeasonChain,
} from './src/utils/aniCore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HISTORY_FILE = path.resolve(__dirname, '.anigruv-history.json');
const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const ANISKIP_ENDPOINT = 'https://api.aniskip.com/v2/skip-times';
const ANIMESCHEDULE_ENDPOINT = 'https://animeschedule.net/api/v3/anime';
const GOGO_BASE = 'https://gogoanimes.fi';
const MEGAPLAY_BASE = 'https://megaplay.buzz';
const SOURCE_ENC_KEY = 'i?LMTAx0Q6,:}50U';
const SOURCE_ENC_IV = "W0;27ToaUpl_P%'c";
const CDN_TOKEN_SECRET = 'MpCdnT0k3n!9f2K#xQ7vL5mR8wN1pY4s';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const HAS_FFMPEG = (() => {
  try {
    const res = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return res.status === 0;
  } catch {
    return false;
  }
})();

const slugCache = new Map<string, string>();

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

function b64UrlEncode(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decryptMegaPlayEnc(enc: string): string {
  const key = Buffer.alloc(32);
  Buffer.from(SOURCE_ENC_KEY, 'utf8').copy(key);
  const iv = Buffer.alloc(16);
  Buffer.from(SOURCE_ENC_IV, 'utf8').copy(iv);
  const b64 = enc.replace(/-/g, '+').replace(/_/g, '/');
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  const dec = Buffer.concat([decipher.update(Buffer.from(b64, 'base64')), decipher.final()]);
  const parsed = JSON.parse(dec.toString('utf8')) as { file?: string };
  if (!parsed.file) throw new Error('Missing file in decrypted payload');
  return parsed.file;
}

function signMegaPlayUrl(fileUrl: string, mode: string): string {
  const audioType = mode === 'dub' ? 'dub' : 'sub';
  let signed = fileUrl;
  if (/\/master\.m3u8(?:\?|$)/i.test(signed) && !/[?&]t=/.test(signed)) {
    signed += (signed.includes('?') ? '&' : '?') + `t=${audioType}`;
  }
  const pathMatch = signed.match(/\/([a-f0-9]{32})\/([a-f0-9]{32})\//i);
  if (pathMatch && !/[?&]token=/.test(signed)) {
    const pathKey = `${pathMatch[1].toLowerCase()}/${pathMatch[2].toLowerCase()}`;
    const exp = Math.floor(Date.now() / 1000) + 14400;
    const msg = `${exp}|${pathKey}`;
    const sig = crypto.createHmac('sha256', CDN_TOKEN_SECRET).update(msg).digest();
    const token = `${b64UrlEncode(msg)}.${b64UrlEncode(sig)}`;
    signed += (signed.includes('?') ? '&' : '?') + `token=${encodeURIComponent(token)}`;
  }
  return signed;
}

function buildSearchQueries(displayTitle: string, romajiTitle?: string): string[] {
  const list: string[] = [];
  const push = (val?: string) => {
    if (!val) return;
    const cleaned = val
      .replace(/[’'`]/g, '')
      .replace(/[:\-–—/!?.,()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length >= 2 && !list.includes(cleaned)) list.push(cleaned);
  };
  push(displayTitle);
  if (displayTitle.includes(':')) push(displayTitle.split(':')[0]);
  const words = displayTitle
    .replace(/[’'`]/g, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/);
  if (words.length > 2) push(words.slice(0, 2).join(' '));
  if (words.length > 1) push(words[0]);
  if (romajiTitle && romajiTitle !== displayTitle) push(romajiTitle);
  return list;
}

function pickBestSlug(
  candidates: Array<{ slug: string; title: string }>,
  targetTitle: string,
  mode: string
) {
  if (candidates.length === 0) return null;
  const normalizeTokens = (s: string) =>
    s
      .toLowerCase()
      .replace(/[’'`]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 0 && w !== 'dub' && w !== 'sub');

  const targetTokens = normalizeTokens(targetTitle);
  const targetHasSeason = /\b(season|part|2nd|3rd|4th|ii|iii)\b/i.test(targetTitle);
  const wantDub = mode === 'dub';

  let best: { slug: string; title: string } | null = null;
  let bestScore = -Infinity;

  for (const cand of candidates) {
    const isDubSlug = cand.slug.endsWith('-dub') || /\(dub\)/i.test(cand.title);
    if (wantDub !== isDubSlug) continue;
    const candTokens = normalizeTokens(cand.title);
    const overlap = targetTokens.filter((t) => candTokens.includes(t)).length;
    const extraPenalty = Math.abs(candTokens.length - targetTokens.length) * 0.4;
    const isMini =
      /\b(mini|special|ova|recap)\b/i.test(cand.title) && !/\b(mini|special|ova|recap)\b/i.test(targetTitle);
    const candHasSeason = /\b(season|part|2nd|3rd|4th)\b/i.test(cand.title);
    const seasonMismatch = !targetHasSeason && candHasSeason ? 3 : 0;

    const score = overlap * 2 - extraPenalty - (isMini ? 5 : 0) - seasonMismatch;
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best ?? candidates.find((c) => (wantDub ? c.slug.endsWith('-dub') : !c.slug.endsWith('-dub'))) ?? candidates[0];
}

async function resolveGogoMegaPlay(title: string, romaji: string, ep: string, mode: string) {
  const cacheKey = `${title.toLowerCase()}::${mode}`;
  let slug = slugCache.get(cacheKey);

  if (!slug) {
    const queries = buildSearchQueries(title, romaji);
    const seen = new Set<string>();
    const allCandidates: Array<{ slug: string; title: string }> = [];

    for (const q of queries) {
      const searchRes = await fetch(`${GOGO_BASE}/search.html?keyword=${encodeURIComponent(q)}`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(7000),
      });
      if (!searchRes.ok) continue;
      const html = await searchRes.text();
      for (const m of html.matchAll(/href="\/category\/([^"]+)"[^>]*title="([^"]+)"/g)) {
        if (!seen.has(m[1])) {
          seen.add(m[1]);
          allCandidates.push({ slug: m[1], title: m[2] });
        }
      }
      if (allCandidates.length > 0) break;
    }

    const picked = pickBestSlug(allCandidates, title, mode);
    if (!picked) {
      return null;
    }
    slug = picked.slug;
    slugCache.set(cacheKey, slug);
  }

  const epUrl = `${GOGO_BASE}/${slug}-episode-${encodeURIComponent(ep)}`;
  const epRes = await fetch(epUrl, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(7000),
  });
  if (!epRes.ok) {
    slugCache.delete(cacheKey);
    return null;
  }
  const epHtml = await epRes.text();

  const vidMatch = epHtml.match(/(?:data-video|iframe[^>]+src)="(https?:[^"]+)"/);
  if (!vidMatch?.[1]) return null;

  const epIdMatch = vidMatch[1].match(/[?&]ep=(\d+)/);
  if (!epIdMatch?.[1]) return null;

  const mpEmbedUrl = `${MEGAPLAY_BASE}/stream/s-2/${epIdMatch[1]}/${mode === 'dub' ? 'dub' : 'sub'}?autostart=true`;
  const mpRes = await fetch(mpEmbedUrl, {
    headers: { 'User-Agent': USER_AGENT, Referer: 'https://gogoanime.me.uk/' },
    signal: AbortSignal.timeout(7000),
  });
  if (!mpRes.ok) return null;
  const mpHtml = await mpRes.text();

  const dataIdMatch = mpHtml.match(/data-id="(\d+)"/);
  if (!dataIdMatch?.[1]) return null;

  const srcRes = await fetch(`${MEGAPLAY_BASE}/stream/getSources?id=${dataIdMatch[1]}`, {
    headers: {
      'User-Agent': USER_AGENT,
      Referer: mpEmbedUrl,
      'X-Requested-With': 'XMLHttpRequest',
    },
    signal: AbortSignal.timeout(7000),
  });
  if (!srcRes.ok) return null;

  const srcJson = (await srcRes.json()) as {
    enc?: string;
    sources?: Array<{ file?: string }>;
    tracks?: Array<{ file: string; label?: string; kind?: string; default?: boolean }>;
    intro?: { start: number; end: number };
    outro?: { start: number; end: number };
  };

  let masterFile = srcJson.sources?.[0]?.file || '';
  if (!masterFile && srcJson.enc) {
    masterFile = decryptMegaPlayEnc(srcJson.enc);
  }
  if (!masterFile) return null;

  const signedMaster = signMegaPlayUrl(masterFile, mode);
  const subtitles = (srcJson.tracks || [])
    .filter((t) => t.kind === 'captions' && t.file)
    .map((t) => ({
      label: t.label || 'Subtitles',
      url: t.file,
      isDefault: Boolean(t.default),
    }));
  const defaultSub = subtitles.find((s) => s.isDefault) || subtitles.find((s) => /english/i.test(s.label)) || subtitles[0];

  const skipIntervals = [];
  if (srcJson.intro && srcJson.intro.end > srcJson.intro.start) {
    skipIntervals.push({
      skipType: 'op' as const,
      startTime: srcJson.intro.start,
      endTime: srcJson.intro.end,
      episodeLength: srcJson.outro?.end || 1440,
    });
  }
  if (srcJson.outro && srcJson.outro.end > srcJson.outro.start) {
    skipIntervals.push({
      skipType: 'ed' as const,
      startTime: srcJson.outro.start,
      endTime: srcJson.outro.end,
      episodeLength: srcJson.outro.end,
    });
  }

  const sources: Array<{
    quality: string;
    server: string;
    url: string;
    referer: string;
    origin: string;
    isHls: boolean;
    downloadable?: boolean;
    subtitleUrl?: string;
    subtitles?: Array<{ label: string; url: string; isDefault?: boolean }>;
  }> = [];

  // Parse master playlist for quality options (1080p, 720p, etc.)
  try {
    const m3u8Res = await fetch(signedMaster, {
      headers: { 'User-Agent': USER_AGENT, Referer: `${MEGAPLAY_BASE}/`, Origin: MEGAPLAY_BASE },
      signal: AbortSignal.timeout(6000),
    });
    if (m3u8Res.ok) {
      const m3u8Text = await m3u8Res.text();
      const masterUrlObj = new URL(signedMaster);
      const tokenSearch = masterUrlObj.search;
      const lines = m3u8Text.replace(/\r/g, '').split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith('#EXT-X-STREAM-INF:') && lines[i + 1] && !lines[i + 1].startsWith('#')) {
          const resM = lines[i].match(/RESOLUTION=\d+x(\d+)/);
          const quality = resM ? `${resM[1]}p` : 'auto';
          let variantUrl = resolvePlaylistUrl(lines[i + 1], signedMaster);
          if (tokenSearch && !variantUrl.includes('token=')) {
            variantUrl += (variantUrl.includes('?') ? '&' : '?') + tokenSearch.replace(/^\?/, '');
          }
          sources.push({
            quality,
            server: 'megaplay',
            url: variantUrl,
            referer: `${MEGAPLAY_BASE}/`,
            origin: MEGAPLAY_BASE,
            isHls: true,
            downloadable: true,
            subtitleUrl: defaultSub?.url,
            subtitles,
          });
        }
      }
    }
  } catch {
    // fallback to master URL below
  }

  if (sources.length === 0) {
    sources.push({
      quality: 'auto',
      server: 'megaplay',
      url: signedMaster,
      referer: `${MEGAPLAY_BASE}/`,
      origin: MEGAPLAY_BASE,
      isHls: true,
      downloadable: true,
      subtitleUrl: defaultSub?.url,
      subtitles,
    });
  } else {
    sources.sort((a, b) => {
      const na = Number.parseInt(a.quality, 10) || 0;
      const nb = Number.parseInt(b.quality, 10) || 0;
      return nb - na;
    });
  }

  return { sources, skipIntervals };
}

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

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
      const genre = String(req.query.genre || '').trim();
      const format = String(req.query.format || '').trim();
      const page = Math.max(1, Number(req.query.page || 1));
      const sort =
        tab === 'popular'
          ? ['POPULARITY_DESC']
          : tab === 'airing'
            ? ['TRENDING_DESC', 'POPULARITY_DESC']
            : ['TRENDING_DESC'];
      const statusFilter = tab === 'airing' ? ', status: RELEASING' : '';
      const genreClause = genre ? ', genre_in: $genreIn' : '';
      const formatClause = format ? ', format: $format' : '';

      const query = `
        query ($page: Int, $sort: [MediaSort]${genre ? ', $genreIn: [String]' : ''}${format ? ', $format: MediaFormat' : ''}) {
          Page(page: $page, perPage: 24) {
            pageInfo { currentPage hasNextPage lastPage total }
            media(type: ANIME, sort: $sort, isAdult: false${statusFilter}${genreClause}${formatClause}) {
              ${MEDIA_FIELDS}
            }
          }
        }
      `;
      const variables: Record<string, unknown> = { page, sort };
      if (genre) variables.genreIn = [genre];
      if (format) variables.format = format;

      const data = (await queryAniList(query, variables)) as {
        Page: {
          pageInfo?: { currentPage?: number; hasNextPage?: boolean; lastPage?: number; total?: number };
          media: AniListMedia[];
        };
      };
      const pi = data.Page.pageInfo;
      res.json({
        items: data.Page.media.map(mapAniListMedia),
        pageInfo: {
          currentPage: pi?.currentPage ?? page,
          hasNextPage: Boolean(pi?.hasNextPage),
          lastPage: Math.max(page, pi?.lastPage ?? page),
          total: pi?.total,
        },
      });
    } catch (err) {
      res.status(502).json({
        error: (err as Error).message,
        items: [],
        pageInfo: { currentPage: 1, hasNextPage: false, lastPage: 1 },
      });
    }
  });

  app.get('/api/search', async (req, res) => {
    try {
      const rawQ = String(req.query.q || '').trim();
      const extraGenre = String(req.query.genre || '').trim();
      const extraFormat = String(req.query.format || '').trim();
      const page = Math.max(1, Number(req.query.page || 1));
      if (!rawQ && !extraGenre && !extraFormat) {
        return res.json({ items: [], pageInfo: { currentPage: 1, hasNextPage: false, lastPage: 1 } });
      }

      const parsed = parseSmartSearchQuery(rawQ);
      const searchText = parsed.expandedQuery || parsed.textQuery;
      const genre = extraGenre || parsed.genre || '';
      const format = extraFormat || parsed.format || '';
      const year = parsed.year;

      const runSearch = async (term: string) => {
        const varDefs = [
          '$page: Int',
          term ? '$search: String' : null,
          genre ? '$genreIn: [String]' : null,
          format ? '$format: MediaFormat' : null,
          year ? '$seasonYear: Int' : null,
        ].filter(Boolean);
        const args = [
          term ? 'search: $search' : null,
          genre ? 'genre_in: $genreIn' : null,
          format ? 'format: $format' : null,
          year ? 'seasonYear: $seasonYear' : null,
        ].filter(Boolean);
        const sortOrder = term ? '[SEARCH_MATCH, POPULARITY_DESC]' : '[POPULARITY_DESC]';

        const query = `
          query (${varDefs.join(', ')}) {
            Page(page: $page, perPage: 24) {
              pageInfo { currentPage hasNextPage lastPage total }
              media(${args.join(', ')}, type: ANIME, isAdult: false, sort: ${sortOrder}) {
                ${MEDIA_FIELDS}
              }
            }
          }
        `;
        const vars: Record<string, unknown> = { page };
        if (term) vars.search = term;
        if (genre) vars.genreIn = [genre];
        if (format) vars.format = format;
        if (year) vars.seasonYear = year;

        const data = (await queryAniList(query, vars)) as {
          Page: {
            pageInfo?: { currentPage?: number; hasNextPage?: boolean; lastPage?: number; total?: number };
            media: AniListMedia[];
          };
        };
        return {
          items: data.Page.media.map(mapAniListMedia),
          pageInfo: {
            currentPage: data.Page.pageInfo?.currentPage ?? page,
            hasNextPage: Boolean(data.Page.pageInfo?.hasNextPage),
            lastPage: Math.max(page, data.Page.pageInfo?.lastPage ?? page),
            total: data.Page.pageInfo?.total,
          },
        };
      };

      let result = await runSearch(searchText);
      // Fallback for minor typos by probing prefix if full search returned nothing
      if (result.items.length === 0 && page === 1 && searchText.length >= 4) {
        const prefix = searchText.slice(0, Math.max(3, Math.floor(searchText.length * 0.6)));
        result = await runSearch(prefix);
      }

      const ranked = rawQ ? rankAnimeSearchResults(result.items, rawQ) : result.items;
      res.json({ items: ranked, pageInfo: result.pageInfo, parsed });
    } catch (err) {
      res.status(502).json({
        error: (err as Error).message,
        items: [],
        pageInfo: { currentPage: 1, hasNextPage: false, lastPage: 1 },
      });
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
            relations {
              edges {
                relationType(version: 2)
                node {
                  type
                  isAdult
                  ${MEDIA_FIELDS}
                }
              }
            }
          }
        }
      `;
      const data = (await queryAniList(query, { id })) as {
        Media: AniListMedia & {
          relations?: {
            edges?: Array<{
              relationType?: string;
              node?: AniListMedia & { type?: string; isAdult?: boolean };
            }>;
          };
        };
      };
      const anime = mapAniListMedia(data.Media);
      const airedCount = anime.nextAiringEpisode
        ? Math.max(1, anime.nextAiringEpisode.episode - 1)
        : anime.episodes || 12;
      const episodeNumbers = Array.from({ length: Math.min(airedCount, 2000) }, (_, idx) => idx + 1);

      const allowedRel = new Set(['PREQUEL', 'SEQUEL', 'PARENT', 'SIDE_STORY', 'SPIN_OFF']);
      const rawSeasons = [
        { ...anime, relationType: 'CURRENT' },
        ...(data.Media.relations?.edges || [])
          .filter(
            (e) =>
              e.node &&
              e.node.type === 'ANIME' &&
              !e.node.isAdult &&
              e.relationType &&
              allowedRel.has(e.relationType)
          )
          .map((e) => ({
            ...mapAniListMedia(e.node!),
            relationType: e.relationType!,
          })),
      ];
      const seasons = sortAnimeSeasonChain(rawSeasons, anime.id);

      res.json({ anime, episodeNumbers, seasons });
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  });

  app.get('/api/stream', async (req, res) => {
    const title = String(req.query.title || 'Anime');
    const romaji = String(req.query.romaji || '');
    const ep = String(req.query.ep || '1');
    const mode = String(req.query.mode || 'sub');
    const quality = String(req.query.quality || 'best');

    try {
      const resolved = await resolveGogoMegaPlay(title, romaji, ep, mode);
      if (resolved && resolved.sources.length > 0) {
        const selected =
          quality !== 'best'
            ? resolved.sources.find((s) => s.quality.toLowerCase() === quality.toLowerCase()) || resolved.sources[0]
            : resolved.sources[0];

        return res.json({
          ok: true,
          supportsDownload: true,
          sources: resolved.sources,
          selected,
          skipIntervals: resolved.skipIntervals,
        });
      }
    } catch {
      // fall through
    }

    return res.json({
      ok: false,
      message: 'This episode stream was not found on the provider. Try switching Sub/Dub or another episode.',
      sources: [],
      selected: null,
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
      if (referer) {
        headers.Referer = referer;
      } else if (target.includes('.vtt')) {
        headers.Referer = `${MEGAPLAY_BASE}/`;
      }
      if (origin) {
        headers.Origin = origin;
      } else if (target.includes('.vtt')) {
        headers.Origin = MEGAPLAY_BASE;
      }

      const upstream = await fetch(target, { headers, signal: AbortSignal.timeout(15000) });
      let contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      res.status(upstream.status);
      res.setHeader('Access-Control-Allow-Origin', '*');

      if (target.includes('.vtt')) {
        res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
        const vttText = await upstream.text();
        return res.send(vttText);
      }

      if (target.includes('.m3u8') || contentType.includes('mpegurl')) {
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        const text = await upstream.text();
        const targetObj = new URL(target);
        const tokenParams = targetObj.search ? targetObj.search.replace(/^\?/, '') : '';
        const rewritten = text
          .split('\n')
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith('#')) {
              return line.replace(/URI="([^"]+)"/g, (_m, uri) => {
                let abs = resolvePlaylistUrl(uri, target);
                if (tokenParams && !abs.includes('token=') && abs.includes('.m3u8')) {
                  abs += (abs.includes('?') ? '&' : '?') + tokenParams;
                }
                const params = new URLSearchParams({ url: abs });
                if (referer) params.set('referer', referer);
                if (origin) params.set('origin', origin);
                return `URI="/api/hls-proxy?${params.toString()}"`;
              });
            }
            let abs = resolvePlaylistUrl(trimmed, target);
            if (tokenParams && !abs.includes('token=') && abs.includes('.m3u8')) {
              abs += (abs.includes('?') ? '&' : '?') + tokenParams;
            }
            const params = new URLSearchParams({ url: abs });
            if (referer) params.set('referer', referer);
            if (origin) params.set('origin', origin);
            return `/api/hls-proxy?${params.toString()}`;
          })
          .join('\n');
        return res.send(rewritten);
      }

      if (target.includes('seg-') || contentType.startsWith('text/plain')) {
        contentType = 'video/mp2t';
      }
      res.setHeader('Content-Type', contentType);
      const buf = Buffer.from(await upstream.arrayBuffer());
      return res.send(buf);
    } catch (err) {
      return res.status(502).send((err as Error).message);
    }
  });

  app.get('/api/download', async (req, res) => {
    const target = String(req.query.url || '').trim();
    const referer = String(req.query.referer || '').trim();
    const origin = String(req.query.origin || '').trim();
    const rawFilename = String(req.query.filename || 'episode.mp4');
    const isProbe = String(req.query.probe || '') === '1';

    if (!isSafeExternalHttpUrl(target)) {
      return res.status(400).json({ ok: false, error: 'Invalid or restricted stream URL.' });
    }

    const baseName = rawFilename
      .replace(/[\r\n"\\/:*?<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\.(mp4|ts)$/i, '') || 'anigruv-episode';

    const headers: Record<string, string> = { 'User-Agent': USER_AGENT };
    if (referer) headers.Referer = referer;
    if (origin) headers.Origin = origin;

    const ac = new AbortController();
    let aborted = false;
    let ffProc: ReturnType<typeof spawn> | null = null;
    res.on('close', () => {
      if (!res.writableFinished) {
        aborted = true;
        ac.abort();
        ffProc?.kill('SIGKILL');
      }
    });

    try {
      const firstRes = await fetch(target, {
        headers,
        signal: AbortSignal.any([ac.signal, AbortSignal.timeout(15000)]),
      });
      if (!firstRes.ok) {
        return res.status(502).json({ ok: false, error: `Upstream server returned HTTP ${firstRes.status}.` });
      }

      const contentType = (firstRes.headers.get('content-type') || '').toLowerCase();
      const looksLikeM3u8 = target.toLowerCase().includes('.m3u8') || contentType.includes('mpegurl');

      if (!looksLikeM3u8) {
        if (isProbe) {
          await firstRes.body?.cancel().catch(() => {});
          return res.json({ ok: true, format: 'mp4' });
        }
        const safeVideoExt = contentType.includes('webm') ? 'webm' : 'mp4';
        res.setHeader('Content-Type', contentType || 'video/mp4');
        res.setHeader('Content-Disposition', `attachment; filename="${baseName}.${safeVideoExt}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const contentLen = firstRes.headers.get('content-length');
        if (contentLen) res.setHeader('Content-Length', contentLen);
        if (!firstRes.body) return res.status(502).end();
        const nodeStream = Readable.fromWeb(firstRes.body as unknown as import('stream/web').ReadableStream);
        nodeStream.on('error', () => {
          if (!res.writableEnded) res.end();
        });
        return nodeStream.pipe(res);
      }

      let playlistUrl = target;
      let playlistText = await firstRes.text();

      // If target is a master playlist, pick the highest resolution variant automatically
      if (playlistText.includes('#EXT-X-STREAM-INF:')) {
        const lines = playlistText.replace(/\r/g, '').split('\n');
        let bestVariantUrl = '';
        let bestHeight = -1;
        const targetObj = new URL(playlistUrl);
        const tokenParams = targetObj.search ? targetObj.search.replace(/^\?/, '') : '';
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].startsWith('#EXT-X-STREAM-INF:') && lines[i + 1] && !lines[i + 1].startsWith('#')) {
            const resM = lines[i].match(/RESOLUTION=\d+x(\d+)/);
            const h = resM ? Number.parseInt(resM[1], 10) : 0;
            let abs = resolvePlaylistUrl(lines[i + 1], playlistUrl);
            if (tokenParams && !abs.includes('token=') && abs.includes('.m3u8')) {
              abs += (abs.includes('?') ? '&' : '?') + tokenParams;
            }
            if (h > bestHeight) {
              bestHeight = h;
              bestVariantUrl = abs;
            }
          }
        }
        if (bestVariantUrl && isSafeExternalHttpUrl(bestVariantUrl)) {
          const variantRes = await fetch(bestVariantUrl, {
            headers,
            signal: AbortSignal.any([ac.signal, AbortSignal.timeout(15000)]),
          });
          if (!variantRes.ok) {
            return res.status(502).json({ ok: false, error: `Failed to fetch video playlist (HTTP ${variantRes.status}).` });
          }
          playlistUrl = bestVariantUrl;
          playlistText = await variantRes.text();
        }
      }

      const encryptedMatch = playlistText.match(/#EXT-X-KEY:[^\n]*METHOD=([^,\s]+)/i);
      if (encryptedMatch && encryptedMatch[1].toUpperCase() !== 'NONE') {
        return res.status(422).json({
          ok: false,
          error: 'This encrypted stream cannot be downloaded directly.',
        });
      }

      const playlistObj = new URL(playlistUrl);
      const tokenParams = playlistObj.search ? playlistObj.search.replace(/^\?/, '') : '';
      const segmentUrls: string[] = [];
      for (const line of playlistText.replace(/\r/g, '').split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        let abs = resolvePlaylistUrl(trimmed, playlistUrl);
        if (tokenParams && !abs.includes('token=') && abs.includes('.m3u8')) {
          abs += (abs.includes('?') ? '&' : '?') + tokenParams;
        }
        if (isSafeExternalHttpUrl(abs)) {
          segmentUrls.push(abs);
        }
      }

      if (segmentUrls.length === 0) {
        return res.status(502).json({ ok: false, error: 'No downloadable video segments found.' });
      }

      const outputExt = HAS_FFMPEG ? 'mp4' : 'ts';
      if (isProbe) {
        return res.json({ ok: true, segments: segmentUrls.length, format: outputExt });
      }

      res.setHeader('Content-Type', HAS_FFMPEG ? 'video/mp4' : 'video/mp2t');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}.${outputExt}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');

      const writeChunk = (sink: NodeJS.WritableStream, chunk: Buffer): Promise<void> =>
        new Promise((resolve, reject) => {
          if (aborted) return resolve();
          const ok = sink.write(chunk, (err) => {
            if (err) reject(err);
          });
          if (ok) resolve();
          else sink.once('drain', resolve);
        });

      let sink: NodeJS.WritableStream = res;

      if (HAS_FFMPEG) {
        ffProc = spawn('ffmpeg', [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'mpegts',
          '-i',
          'pipe:0',
          '-c',
          'copy',
          '-bsf:a',
          'aac_adtstoasc',
          '-movflags',
          'frag_keyframe+empty_moov+default_base_moof',
          '-f',
          'mp4',
          'pipe:1',
        ]);
        ffProc.stdout?.pipe(res);
        ffProc.on('error', () => {
          aborted = true;
          ac.abort();
          if (!res.writableEnded) res.end();
        });
        if (ffProc.stdin) {
          ffProc.stdin.on('error', () => {
            // ignore broken pipe on client abort
          });
          sink = ffProc.stdin;
        }
      }

      const BATCH_SIZE = 4;
      for (let i = 0; i < segmentUrls.length && !aborted; i += BATCH_SIZE) {
        const batch = segmentUrls.slice(i, i + BATCH_SIZE);
        const buffers = await Promise.all(
          batch.map(async (segUrl) => {
            const segRes = await fetch(segUrl, {
              headers,
              signal: AbortSignal.any([ac.signal, AbortSignal.timeout(20000)]),
            });
            if (!segRes.ok) {
              throw new Error(`Segment HTTP ${segRes.status}`);
            }
            return Buffer.from(await segRes.arrayBuffer());
          })
        );
        for (const buf of buffers) {
          if (aborted) break;
          await writeChunk(sink, buf);
        }
      }

      if (ffProc?.stdin) {
        ffProc.stdin.end();
      } else if (!res.writableEnded) {
        res.end();
      }
    } catch (err) {
      if (aborted) return;
      if (!res.headersSent) {
        return res.status(502).json({ ok: false, error: (err as Error).message || 'Download failed.' });
      }
      if (!res.writableEnded) res.end();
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
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AniGruv server running on http://localhost:${PORT}`);
  });
}

startServer();
