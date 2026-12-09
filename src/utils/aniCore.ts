import type { AnimeSeasonItem, AudioMode, QualityPref, SkipInterval, StreamSource } from '../types/anime';

export function resolvePlaylistUrl(entry: string, masterUrl: string): string {
  const trimmed = entry.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }
  const cleanMaster = masterUrl.split('?')[0];
  try {
    const parsed = new URL(cleanMaster);
    if (trimmed.startsWith('/')) {
      return `${parsed.origin}${trimmed}`;
    }
    const baseDir = cleanMaster.substring(0, cleanMaster.lastIndexOf('/') + 1);
    return `${baseDir}${trimmed}`;
  } catch {
    return trimmed;
  }
}

export interface ParsedM3u8 {
  variants: Array<{ quality: string; url: string; height: number }>;
  audioUrl: string;
}

export function parseM3u8Playlist(playlistText: string, masterUrl: string): ParsedM3u8 {
  const normalized = playlistText.replace(/\r/g, '');
  if (!normalized.includes('#EXTM3U')) {
    return { variants: [], audioUrl: '' };
  }

  const lines = normalized.split('\n').map((l) => l.trim());
  let audioUrl = '';

  for (const line of lines) {
    if (line.startsWith('#EXT-X-MEDIA:') && line.includes('TYPE=AUDIO')) {
      const uriMatch = line.match(/URI="([^"]+)"/);
      if (uriMatch) {
        const candidate = resolvePlaylistUrl(uriMatch[1], masterUrl);
        if (line.includes('DEFAULT=YES') || !audioUrl) {
          audioUrl = candidate;
        }
      }
    }
  }

  const variants: Array<{ quality: string; url: string; height: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const nextLine = lines[i + 1];
      if (!nextLine || nextLine.startsWith('#')) continue;
      const resMatch = line.match(/RESOLUTION=\d+x(\d+)/);
      const height = resMatch ? Number.parseInt(resMatch[1], 10) : 0;
      const quality = height > 0 ? `${height}p` : 'default';
      variants.push({
        quality,
        height,
        url: resolvePlaylistUrl(nextLine, masterUrl),
      });
    }
  }

  variants.sort((a, b) => b.height - a.height);
  if (variants.length === 0) {
    variants.push({ quality: 'default', height: 0, url: masterUrl });
  }

  return { variants, audioUrl };
}

export function selectStreamQuality(sources: StreamSource[], preferred: QualityPref): StreamSource | null {
  if (sources.length === 0) return null;

  const numericHeight = (q: string): number => {
    const m = q.match(/(\d{3,4})/);
    return m ? Number.parseInt(m[1], 10) : 0;
  };

  const sorted = [...sources].sort((a, b) => numericHeight(b.quality) - numericHeight(a.quality));
  if (preferred === 'best') {
    return sorted[0];
  }

  const exact = sorted.find((s) => s.quality.toLowerCase() === preferred.toLowerCase());
  if (exact) return exact;

  const targetHeight = numericHeight(preferred);
  const closestBelow = sorted.find((s) => numericHeight(s.quality) > 0 && numericHeight(s.quality) <= targetHeight);
  return closestBelow ?? sorted[0];
}

export function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function clampSeekTime(currentTime: number, deltaSeconds: number, duration: number): number {
  const safeCurrent = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
  const target = safeCurrent + deltaSeconds;
  if (Number.isFinite(duration) && duration > 0) {
    return Math.max(0, Math.min(duration, target));
  }
  return Math.max(0, target);
}

export function cleanCueText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\r/g, '')
    .trim();
}

export function formatCountdownSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'Airing now';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

export function parseAniSkipIntervals(payload: unknown): SkipInterval[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = payload as {
    found?: boolean;
    results?: Array<{ skipType?: string; interval?: { startTime?: number; endTime?: number }; episodeLength?: number }>;
  };
  if (!data.found || !Array.isArray(data.results)) return [];

  return data.results
    .filter((r) => r.interval && typeof r.interval.startTime === 'number' && typeof r.interval.endTime === 'number')
    .map((r) => ({
      skipType: (r.skipType as SkipInterval['skipType']) || 'op',
      startTime: r.interval!.startTime!,
      endTime: r.interval!.endTime!,
      episodeLength: r.episodeLength ?? r.interval!.endTime!,
    }))
    .sort((a, b) => a.startTime - b.startTime);
}

export function getActiveSkipInterval(intervals: SkipInterval[], currentTime: number): SkipInterval | null {
  return intervals.find((item) => currentTime >= item.startTime && currentTime < item.endTime - 0.5) ?? null;
}

/**
 * Produces prioritized, punctuation-safe search queries for anime title lookup.
 */
export function buildSearchCandidates(displayTitle: string, romajiTitle?: string | null): string[] {
  const candidates: string[] = [];
  const push = (val?: string | null) => {
    if (!val) return;
    const cleaned = val
      .replace(/[’'`]/g, '')
      .replace(/[:\-–—/!?.,()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length >= 2 && !candidates.includes(cleaned)) {
      candidates.push(cleaned);
    }
  };

  push(displayTitle);
  if (displayTitle.includes(':')) {
    push(displayTitle.split(':')[0]);
  }
  const words = displayTitle
    .replace(/[’'`]/g, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/);
  if (words.length > 2) {
    push(words.slice(0, 2).join(' '));
  }
  if (words.length > 1) {
    push(words[0]);
  }
  if (romajiTitle && romajiTitle !== displayTitle) {
    push(romajiTitle);
  }
  return candidates;
}

export interface SlugCandidate {
  slug: string;
  title: string;
}

/**
 * Picks the best matching anime slug for the requested title & Sub/Dub preference.
 */
export function pickBestAnimeSlug(
  candidates: SlugCandidate[],
  targetTitle: string,
  mode: AudioMode
): SlugCandidate | null {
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

  let best: SlugCandidate | null = null;
  let bestScore = -Infinity;

  for (const cand of candidates) {
    const isDubSlug = cand.slug.endsWith('-dub') || /\(dub\)/i.test(cand.title);
    if (wantDub !== isDubSlug) continue;

    const candTokens = normalizeTokens(cand.title);
    const overlap = targetTokens.filter((t) => candTokens.includes(t)).length;
    const extraPenalty = Math.abs(candTokens.length - targetTokens.length) * 0.4;
    const isMini = /\b(mini|special|ova|recap)\b/i.test(cand.title) && !/\b(mini|special|ova|recap)\b/i.test(targetTitle);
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

const ANIME_ALIAS_MAP: Record<string, string> = {
  aot: 'Attack on Titan',
  snk: 'Shingeki no Kyojin',
  jjk: 'Jujutsu Kaisen',
  csm: 'Chainsaw Man',
  opm: 'One Punch Man',
  mha: 'My Hero Academia',
  bnha: 'My Hero Academia',
  kny: 'Demon Slayer Kimetsu no Yaiba',
  ds: 'Demon Slayer',
  fma: 'Fullmetal Alchemist',
  fmab: 'Fullmetal Alchemist Brotherhood',
  sao: 'Sword Art Online',
  hxh: 'Hunter x Hunter',
  rezero: 'Re:ZERO Starting Life in Another World',
  're zero': 'Re:ZERO Starting Life in Another World',
  tensura: 'That Time I Got Reincarnated as a Slime',
  slime: 'That Time I Got Reincarnated as a Slime',
  oshinoko: 'Oshi no Ko',
  konosuba: 'KONOSUBA',
  konasuba: 'KONOSUBA',
  dandadan: 'DAN DA DAN',
  onepiece: 'One Piece',
  dbz: 'Dragon Ball Z',
  dbs: 'Dragon Ball Super',
  'bleach tybw': 'Bleach Thousand-Year Blood War',
  tybw: 'Bleach Thousand-Year Blood War',
  'mob psycho': 'Mob Psycho 100',
  apothecary: 'The Apothecary Diaries',
  friren: 'Frieren',
  jujitsu: 'Jujutsu Kaisen',
  chainsw: 'Chainsaw Man',
};

export interface SmartSearchParsed {
  raw: string;
  textQuery: string;
  expandedQuery: string;
  year: number | null;
  format: 'TV' | 'MOVIE' | 'OVA' | 'ONA' | 'SPECIAL' | null;
  genre: string | null;
}

export function parseSmartSearchQuery(raw: string): SmartSearchParsed {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { raw: '', textQuery: '', expandedQuery: '', year: null, format: null, genre: null };
  }

  let year: number | null = null;
  let format: SmartSearchParsed['format'] = null;
  let genre: string | null = null;
  const remaining: string[] = [];

  for (const token of trimmed.split(/\s+/)) {
    const lower = token.toLowerCase();
    if (/^year:(19\d{2}|20\d{2})$/.test(lower)) {
      year = Number.parseInt(lower.slice(5), 10);
    } else if (/^(19\d{2}|20\d{2})$/.test(lower)) {
      year = Number.parseInt(lower, 10);
    } else if (/^genre:([a-z-]+)$/i.test(lower)) {
      const g = token.slice(6).replace(/-/g, ' ');
      genre = g.charAt(0).toUpperCase() + g.slice(1);
    } else if (lower === 'format:movie' || lower === 'movie') {
      format = 'MOVIE';
    } else if (lower === 'format:tv') {
      format = 'TV';
    } else if (lower === 'format:ova' || lower === 'ova') {
      format = 'OVA';
    } else if (lower === 'format:ona' || lower === 'ona') {
      format = 'ONA';
    } else {
      remaining.push(token);
    }
  }

  const textQuery = remaining.join(' ').trim();
  const normalizedKey = textQuery.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
  const expandedQuery = ANIME_ALIAS_MAP[normalizedKey] || textQuery;

  return {
    raw: trimmed,
    textQuery,
    expandedQuery,
    year,
    format,
    genre,
  };
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const temp = dp[i];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i] = Math.min(dp[i] + 1, dp[i - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[a.length];
}

function normalizeTitleForSearch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function rankAnimeSearchResults<
  T extends {
    displayTitle: string;
    title: { english: string | null; romaji: string };
    format: string | null;
    averageScore: number | null;
    seasonYear: number | null;
  },
>(items: T[], rawQuery: string): T[] {
  const parsed = parseSmartSearchQuery(rawQuery);
  const queryNorm = normalizeTitleForSearch(parsed.expandedQuery || parsed.textQuery || rawQuery);
  if (!queryNorm) return items;

  const queryTokens = queryNorm.split(' ').filter(Boolean);

  const scored = items.map((item, idx) => {
    const titles = [item.displayTitle, item.title.english || '', item.title.romaji]
      .map(normalizeTitleForSearch)
      .filter(Boolean);

    let bestTitleScore = 0;
    for (const t of titles) {
      let s = 0;
      if (t === queryNorm) s += 120;
      else if (t.startsWith(queryNorm)) s += 85;
      else if (t.includes(queryNorm)) s += 60;

      const candTokens = t.split(' ').filter(Boolean);
      for (const qt of queryTokens) {
        if (candTokens.includes(qt)) {
          s += 24;
        } else if (candTokens.some((ct) => ct.startsWith(qt))) {
          s += 16;
        } else {
          // Fuzzy typo tolerance per word
          const bestFuzzy = candTokens.reduce((acc, ct) => {
            const dist = levenshteinDistance(qt, ct);
            const maxLen = Math.max(qt.length, ct.length);
            if (maxLen >= 4 && dist <= 2) return Math.max(acc, 18 - dist * 5);
            return acc;
          }, 0);
          s += bestFuzzy;
        }
      }
      if (s > bestTitleScore) bestTitleScore = s;
    }

    const formatBoost =
      !parsed.format && item.format === 'TV'
        ? 10
        : parsed.format && item.format === parsed.format
          ? 25
          : 0;
    const scoreBoost = item.averageScore ? item.averageScore * 0.12 : 0;
    const yearBoost = parsed.year && item.seasonYear === parsed.year ? 20 : 0;

    return {
      item,
      idx,
      score: bestTitleScore + formatBoost + scoreBoost + yearBoost,
    };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.map((s) => s.item);
}

export type PaginationToken = number | 'ellipsis';

/**
 * Generates compact pagination items (1 ... 4 5 6 ... 20) for numbered page controls.
 */
export function buildPaginationItems(currentPage: number, lastPage: number): PaginationToken[] {
  const safeLast = Math.max(1, Math.floor(lastPage || 1));
  const safeCurrent = Math.min(safeLast, Math.max(1, Math.floor(currentPage || 1)));

  if (safeLast <= 7) {
    return Array.from({ length: safeLast }, (_, i) => i + 1);
  }

  const items: PaginationToken[] = [1];
  const windowStart = Math.max(2, safeCurrent - 1);
  const windowEnd = Math.min(safeLast - 1, safeCurrent + 1);

  if (windowStart > 2) {
    items.push('ellipsis');
  } else if (safeCurrent <= 3) {
    // Expand early window slightly so 1 2 3 4 ... N looks balanced
    for (let p = 2; p < windowStart; p++) items.push(p);
  }

  const adjustedEnd = safeCurrent <= 2 ? Math.min(safeLast - 1, 4) : windowEnd;
  const adjustedStart = safeCurrent >= safeLast - 1 ? Math.max(2, safeLast - 3) : windowStart;

  for (let p = adjustedStart; p <= adjustedEnd; p++) {
    items.push(p);
  }

  if (adjustedEnd < safeLast - 1) {
    items.push('ellipsis');
  }

  items.push(safeLast);
  return items;
}

export interface StaticEmbedMapping {
  tmdbId?: number | string | null;
  mediaType?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
}

/**
 * Generates direct iframe embed stream sources for static hosting (e.g. GitHub Pages)
 * where a server-side HLS proxy is unavailable.
 */
export function buildStaticEmbedSources(params: {
  anilistId: number;
  episode: number;
  mode: AudioMode;
  format?: string | null;
  mapping?: StaticEmbedMapping | null;
}): StreamSource[] {
  const { anilistId, episode, mode, format, mapping } = params;
  const sources: StreamSource[] = [];

  const tmdbId = mapping?.tmdbId != null ? Number(mapping.tmdbId) : NaN;
  if (Number.isFinite(tmdbId) && tmdbId > 0) {
    const isMovie = format === 'MOVIE' || mapping?.mediaType === 'MOVIE';
    if (isMovie) {
      sources.push(
        {
          quality: 'VidLink',
          server: 'vidlink',
          url: `https://vidlink.pro/movie/${tmdbId}?primaryColor=fe8019&autoplay=false`,
          referer: '',
          origin: '',
          isHls: false,
          isEmbed: true,
          sandboxSafe: false,
        },
        {
          quality: 'Smashy (Safe)',
          server: 'smashystream',
          url: `https://player.smashystream.com/playere.php?tmdb=${tmdbId}`,
          referer: '',
          origin: '',
          isHls: false,
          isEmbed: true,
          sandboxSafe: true,
        },
        {
          quality: 'VidSrc',
          server: 'vidsrc',
          url: `https://vidsrc.to/embed/movie/${tmdbId}`,
          referer: '',
          origin: '',
          isHls: false,
          isEmbed: true,
          sandboxSafe: false,
        },
        {
          quality: 'VidRock',
          server: 'vidrock',
          url: `https://vidrock.net/movie/${tmdbId}`,
          referer: '',
          origin: '',
          isHls: false,
          isEmbed: true,
          sandboxSafe: false,
        }
      );
    } else {
      const season = Math.max(1, mapping?.seasonNumber ?? 1);
      const epNum = Math.max(1, mapping?.episodeNumber ?? episode);
      sources.push(
        {
          quality: 'VidLink',
          server: 'vidlink',
          url: `https://vidlink.pro/tv/${tmdbId}/${season}/${epNum}?primaryColor=fe8019&autoplay=false`,
          referer: '',
          origin: '',
          isHls: false,
          isEmbed: true,
          sandboxSafe: false,
        },
        {
          quality: 'Smashy (Safe)',
          server: 'smashystream',
          url: `https://player.smashystream.com/playere.php?tmdb=${tmdbId}&season=${season}&episode=${epNum}`,
          referer: '',
          origin: '',
          isHls: false,
          isEmbed: true,
          sandboxSafe: true,
        },
        {
          quality: 'VidSrc',
          server: 'vidsrc',
          url: `https://vidsrc.to/embed/tv/${tmdbId}/${season}/${epNum}`,
          referer: '',
          origin: '',
          isHls: false,
          isEmbed: true,
          sandboxSafe: false,
        },
        {
          quality: 'VidRock',
          server: 'vidrock',
          url: `https://vidrock.net/tv/${tmdbId}/${season}/${epNum}`,
          referer: '',
          origin: '',
          isHls: false,
          isEmbed: true,
          sandboxSafe: false,
        }
      );
    }
  }

  const vidNestSource: StreamSource = {
    quality: 'VidNest',
    server: 'vidnest',
    url: `https://vidnest.fun/anime/${anilistId}/${episode}/${mode}?accent=fe8019`,
    referer: '',
    origin: '',
    isHls: false,
    isEmbed: true,
    sandboxSafe: false,
  };

  if (mode === 'dub') {
    return [vidNestSource, ...sources];
  }

  sources.push(vidNestSource);

  return sources;
}

/**
 * When AdBlock Shield is active, strictly retains native HLS streams and
 * sandbox-compatible embeds (never falling back to unsandboxed click-popunder
 * mirrors like VidNest/VidLink/VidSrc/VidRock).
 */
export function filterStreamSourcesForAdBlock(
  sources: StreamSource[],
  adBlockEnabled: boolean
): StreamSource[] {
  if (!adBlockEnabled || sources.length === 0) {
    return sources;
  }

  const nativeStreams = sources.filter((s) => !s.isEmbed);
  const sandboxSafeMirrors = sources.filter((s) => s.isEmbed && Boolean(s.sandboxSafe));

  return [...nativeStreams, ...sandboxSafeMirrors];
}

/**
 * Determines whether the currently active stream source genuinely supports
 * downloading a video file from AniGruv (embed iframes do not unless they
 * expose an explicit downloadUrl).
 */
export function isDownloadSupportedForSource(
  source: StreamSource | null | undefined,
  options?: {
    resolutionSupportsDownload?: boolean;
    hasDownloadProxy?: boolean;
  }
): boolean {
  if (!source) return false;
  if (source.downloadUrl) return true;
  if (source.isEmbed) return false;
  if (source.downloadable === false) return false;
  if (!source.isHls) return true;
  return Boolean(options?.hasDownloadProxy && (source.downloadable ?? options?.resolutionSupportsDownload));
}

export function buildEpisodeDownloadFilename(
  title: string,
  episode: number,
  mode: AudioMode,
  quality: string,
  ext: 'mp4' | 'ts' = 'mp4'
): string {
  const safeTitle =
    title
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80)
      .trim() || 'Anime';
  const safeQuality = (quality || 'auto').replace(/[^a-zA-Z0-9._-]/g, '');
  return `${safeTitle} - Ep ${episode} (${mode.toUpperCase()} ${safeQuality}).${ext}`;
}

export function isSafeExternalHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    const ipv4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (ipv4) {
      const a = Number(ipv4[1]);
      const b = Number(ipv4[2]);
      if (
        a === 10 ||
        a === 127 ||
        a === 0 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168)
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * When strict AdBlock / No-External-Site shield is active, blocks any anchor
 * click targeting _blank or navigating to another origin (while allowing
 * same-origin episode downloads).
 */
export function shouldBlockExternalAnchorClick(params: {
  href: string | null | undefined;
  target?: string | null;
  hasDownload?: boolean;
  currentOrigin: string;
}): boolean {
  const href = (params.href || '').trim();
  if (!href || href.startsWith('#')) return false;
  if (/^javascript:/i.test(href)) return true;

  try {
    const parsed = new URL(href, params.currentOrigin);
    const sameOrigin = parsed.origin === params.currentOrigin;
    if (params.hasDownload && sameOrigin) {
      return false;
    }
    if ((params.target || '').toLowerCase() === '_blank') {
      return true;
    }
    return !sameOrigin;
  } catch {
    return true;
  }
}

const SEASON_ORDER: Record<string, number> = {
  WINTER: 1,
  SPRING: 2,
  SUMMER: 3,
  FALL: 4,
};

const FORMAT_ORDER: Record<string, number> = {
  TV: 0,
  ONA: 1,
  MOVIE: 2,
  OVA: 3,
  SPECIAL: 4,
  TV_SHORT: 5,
};

const RELATION_PRIORITY: Record<string, number> = {
  CURRENT: 0,
  PREQUEL: 1,
  SEQUEL: 2,
  PARENT: 3,
  SIDE_STORY: 4,
  SPIN_OFF: 5,
};

export function sortAnimeSeasonChain(entries: AnimeSeasonItem[], currentId: number): AnimeSeasonItem[] {
  const byId = new Map<number, AnimeSeasonItem>();
  for (const item of entries) {
    if (!item || !Number.isFinite(item.id)) continue;
    const normalized: AnimeSeasonItem =
      item.id === currentId ? { ...item, relationType: 'CURRENT' } : item;
    const prev = byId.get(item.id);
    if (!prev) {
      byId.set(item.id, normalized);
    } else {
      const prevRank = RELATION_PRIORITY[prev.relationType] ?? 99;
      const nextRank = RELATION_PRIORITY[normalized.relationType] ?? 99;
      if (nextRank < prevRank) {
        byId.set(item.id, normalized);
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const yearA = a.seasonYear ?? 9999;
    const yearB = b.seasonYear ?? 9999;
    if (yearA !== yearB) return yearA - yearB;

    const seasonA = a.season ? (SEASON_ORDER[a.season] ?? 9) : 9;
    const seasonB = b.season ? (SEASON_ORDER[b.season] ?? 9) : 9;
    if (seasonA !== seasonB) return seasonA - seasonB;

    const fmtA = a.format ? (FORMAT_ORDER[a.format] ?? 9) : 9;
    const fmtB = b.format ? (FORMAT_ORDER[b.format] ?? 9) : 9;
    if (fmtA !== fmtB) return fmtA - fmtB;

    return a.id - b.id;
  });
}

export function formatRelationBadge(relationType: string, format: string | null, isCurrent: boolean): string {
  if (isCurrent || relationType === 'CURRENT') return 'Current';
  if (relationType === 'SEQUEL') return format === 'MOVIE' ? 'Sequel Movie' : 'Sequel';
  if (relationType === 'PREQUEL') return format === 'MOVIE' ? 'Prequel Movie' : 'Prequel';
  if (relationType === 'PARENT') return 'Parent Story';
  if (relationType === 'SIDE_STORY') return format === 'MOVIE' ? 'Movie' : 'Side Story';
  if (relationType === 'SPIN_OFF') return 'Spin-Off';
  return format || 'Related';
}


