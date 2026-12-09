import type {
  AnimeItem,
  AnimeSeasonItem,
  AudioMode,
  CatalogPageResult,
  CatalogTab,
  HistoryEntry,
  PageInfo,
  QualityPref,
  ScheduleItem,
  SkipInterval,
  StreamResolution,
} from '../types/anime';
import {
  buildStaticEmbedSources,
  parseAniSkipIntervals,
  parseSmartSearchQuery,
  rankAnimeSearchResults,
  sortAnimeSeasonChain,
  type StaticEmbedMapping,
} from '../utils/aniCore';

const LOCAL_HISTORY_KEY = 'anigruv-history-v1';
const SETTINGS_KEY = 'anigruv-settings-v1';
const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const ANISKIP_ENDPOINT = 'https://api.aniskip.com/v2/skip-times';

const ANILIST_MEDIA_FIELDS = `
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

interface RawAniListMedia {
  id: number;
  idMal: number | null;
  title: { english: string | null; romaji: string; native?: string | null };
  coverImage?: { extraLarge?: string; large?: string };
  bannerImage: string | null;
  description: string | null;
  episodes: number | null;
  duration: number | null;
  status: string;
  seasonYear: number | null;
  season: string | null;
  format: string | null;
  averageScore: number | null;
  genres?: string[];
  nextAiringEpisode: { episode: number; timeUntilAiring: number; airingAt: number } | null;
  trailer: { id: string; site: string; thumbnail: string } | null;
}

function stripHtmlTags(raw: string | null): string {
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

function mapAniListMedia(m: RawAniListMedia): AnimeItem {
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
    description: stripHtmlTags(m.description),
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

async function queryAniListDirect(query: string, variables: Record<string, unknown>) {
  const res = await fetch(ANILIST_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`AniList returned HTTP ${res.status}`);
  const json = (await res.json()) as { data?: unknown; errors?: Array<{ message: string }> };
  if (json.errors?.length) throw new Error(json.errors[0].message);
  return json.data;
}

export function getConfiguredStreamServer(): string {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { streamServerUrl?: string };
      if (parsed.streamServerUrl?.trim()) {
        return parsed.streamServerUrl.trim().replace(/\/+$/, '');
      }
    }
  } catch {
    // ignore
  }
  const envBase = (import.meta.env.VITE_API_BASE as string | undefined) || '';
  return envBase.trim().replace(/\/+$/, '');
}

export function isStaticHosting(): boolean {
  if (typeof window === 'undefined') return false;
  if (getConfiguredStreamServer()) return false;
  return window.location.hostname.endsWith('.github.io') || import.meta.env.BASE_URL !== '/';
}

function getApiBase(): string {
  return getConfiguredStreamServer();
}

export function getHlsProxyBaseUrl(): string {
  const base = getApiBase();
  return `${base}/api/hls-proxy`;
}

export function getDownloadBaseUrl(): string {
  if (isStaticHosting()) return '';
  const base = getApiBase();
  return `${base}/api/download`;
}

function normalizePageInfo(
  raw: { currentPage?: number; hasNextPage?: boolean; lastPage?: number; total?: number } | undefined,
  requestedPage: number
): PageInfo {
  return {
    currentPage: raw?.currentPage ?? requestedPage,
    hasNextPage: Boolean(raw?.hasNextPage),
    lastPage: Math.max(requestedPage, raw?.lastPage ?? requestedPage),
    total: raw?.total,
  };
}

export async function fetchCatalog(
  tab: CatalogTab,
  page = 1,
  filters?: { genre?: string; format?: string }
): Promise<CatalogPageResult> {
  if (!isStaticHosting()) {
    try {
      const qs = new URLSearchParams({ tab, page: String(page) });
      if (filters?.genre) qs.set('genre', filters.genre);
      if (filters?.format) qs.set('format', filters.format);
      const res = await fetch(`${getApiBase()}/api/catalog?${qs.toString()}`);
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = (await res.json()) as { items?: AnimeItem[]; pageInfo?: PageInfo };
        return {
          items: data.items || [],
          pageInfo: normalizePageInfo(data.pageInfo, page),
        };
      }
    } catch {
      // fall through to direct AniList CORS request
    }
  }

  const sort =
    tab === 'popular'
      ? ['POPULARITY_DESC']
      : tab === 'airing'
        ? ['TRENDING_DESC', 'POPULARITY_DESC']
        : ['TRENDING_DESC'];
  const statusFilter = tab === 'airing' ? ', status: RELEASING' : '';
  const genre = filters?.genre?.trim() || '';
  const format = filters?.format?.trim() || '';

  const query = `
    query ($page: Int, $sort: [MediaSort]${genre ? ', $genreIn: [String]' : ''}${format ? ', $format: MediaFormat' : ''}) {
      Page(page: $page, perPage: 24) {
        pageInfo { currentPage hasNextPage lastPage total }
        media(type: ANIME, sort: $sort, isAdult: false${statusFilter}${genre ? ', genre_in: $genreIn' : ''}${format ? ', format: $format' : ''}) {
          ${ANILIST_MEDIA_FIELDS}
        }
      }
    }
  `;
  const vars: Record<string, unknown> = { page, sort };
  if (genre) vars.genreIn = [genre];
  if (format) vars.format = format;

  const data = (await queryAniListDirect(query, vars)) as {
    Page: { pageInfo?: PageInfo; media: RawAniListMedia[] };
  };
  return {
    items: data.Page.media.map(mapAniListMedia),
    pageInfo: normalizePageInfo(data.Page.pageInfo, page),
  };
}

export async function searchAnime(
  query: string,
  filters?: { genre?: string; format?: string; page?: number }
): Promise<CatalogPageResult> {
  const trimmed = query.trim();
  const genreFilter = filters?.genre?.trim() || '';
  const formatFilter = filters?.format?.trim() || '';
  const page = Math.max(1, filters?.page ?? 1);
  if (!trimmed && !genreFilter && !formatFilter) {
    return { items: [], pageInfo: { currentPage: 1, hasNextPage: false, lastPage: 1 } };
  }

  if (!isStaticHosting()) {
    try {
      const qs = new URLSearchParams({ page: String(page) });
      if (trimmed) qs.set('q', trimmed);
      if (genreFilter) qs.set('genre', genreFilter);
      if (formatFilter) qs.set('format', formatFilter);
      const res = await fetch(`${getApiBase()}/api/search?${qs.toString()}`);
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = (await res.json()) as { items?: AnimeItem[]; pageInfo?: PageInfo };
        return {
          items: data.items || [],
          pageInfo: normalizePageInfo(data.pageInfo, page),
        };
      }
    } catch {
      // fall through to direct AniList CORS smart search
    }
  }

  const parsed = parseSmartSearchQuery(trimmed);
  const searchTerm = parsed.expandedQuery || parsed.textQuery;
  const genre = genreFilter || parsed.genre || '';
  const format = formatFilter || parsed.format || '';
  const year = parsed.year;

  const runDirect = async (term: string): Promise<CatalogPageResult> => {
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

    const gql = `
      query (${varDefs.join(', ')}) {
        Page(page: $page, perPage: 24) {
          pageInfo { currentPage hasNextPage lastPage total }
          media(${args.join(', ')}, type: ANIME, isAdult: false, sort: ${term ? '[SEARCH_MATCH, POPULARITY_DESC]' : '[POPULARITY_DESC]'}) {
            ${ANILIST_MEDIA_FIELDS}
          }
        }
      }
    `;
    const vars: Record<string, unknown> = { page };
    if (term) vars.search = term;
    if (genre) vars.genreIn = [genre];
    if (format) vars.format = format;
    if (year) vars.seasonYear = year;

    const data = (await queryAniListDirect(gql, vars)) as {
      Page: { pageInfo?: PageInfo; media: RawAniListMedia[] };
    };
    return {
      items: data.Page.media.map(mapAniListMedia),
      pageInfo: normalizePageInfo(data.Page.pageInfo, page),
    };
  };

  let result = await runDirect(searchTerm);
  if (result.items.length === 0 && page === 1 && searchTerm.length >= 4) {
    result = await runDirect(searchTerm.slice(0, Math.max(3, Math.floor(searchTerm.length * 0.6))));
  }
  return {
    items: trimmed ? rankAnimeSearchResults(result.items, trimmed) : result.items,
    pageInfo: result.pageInfo,
  };
}

const ALLOWED_SEASON_RELATIONS = new Set(['PREQUEL', 'SEQUEL', 'PARENT', 'SIDE_STORY', 'SPIN_OFF']);
const MAIN_CHAIN_RELATIONS = new Set(['PREQUEL', 'SEQUEL']);
const seasonChainCache = new Map<number, AnimeSeasonItem[]>();

type RawAniListMediaWithRelations = RawAniListMedia & {
  relations?: {
    edges?: Array<{
      relationType?: string;
      node?: RawAniListMedia & { type?: string; isAdult?: boolean };
    }>;
  };
};

function extractSeasonsFromRelations(
  rootMedia: RawAniListMediaWithRelations,
  currentId: number
): AnimeSeasonItem[] {
  const rootItem = mapAniListMedia(rootMedia);
  const related = (rootMedia.relations?.edges || [])
    .filter(
      (e) =>
        e.node &&
        e.node.type === 'ANIME' &&
        !e.node.isAdult &&
        e.relationType &&
        ALLOWED_SEASON_RELATIONS.has(e.relationType)
    )
    .map((e) => ({
      ...mapAniListMedia(e.node!),
      relationType: e.relationType!,
    }));
  return sortAnimeSeasonChain([{ ...rootItem, relationType: 'CURRENT' }, ...related], currentId);
}

export async function fetchAnimeDetail(
  id: number
): Promise<{ anime: AnimeItem; episodeNumbers: number[]; seasons: AnimeSeasonItem[] }> {
  if (!isStaticHosting()) {
    try {
      const res = await fetch(`${getApiBase()}/api/anime/${id}`);
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const json = (await res.json()) as {
          anime: AnimeItem;
          episodeNumbers: number[];
          seasons?: AnimeSeasonItem[];
        };
        return {
          anime: json.anime,
          episodeNumbers: json.episodeNumbers,
          seasons: sortAnimeSeasonChain(
            json.seasons ?? [{ ...json.anime, relationType: 'CURRENT' }],
            id
          ),
        };
      }
    } catch {
      // fall through to AniList CORS
    }
  }

  const gql = `
    query ($id: Int) {
      Media(id: $id, type: ANIME) {
        ${ANILIST_MEDIA_FIELDS}
        relations {
          edges {
            relationType(version: 2)
            node {
              type
              isAdult
              ${ANILIST_MEDIA_FIELDS}
            }
          }
        }
      }
    }
  `;
  const data = (await queryAniListDirect(gql, { id })) as { Media: RawAniListMediaWithRelations };
  const anime = mapAniListMedia(data.Media);
  const airedCount = anime.nextAiringEpisode
    ? Math.max(1, anime.nextAiringEpisode.episode - 1)
    : anime.episodes || 12;
  const episodeNumbers = Array.from({ length: Math.min(airedCount, 2000) }, (_, idx) => idx + 1);
  const seasons = extractSeasonsFromRelations(data.Media, anime.id);
  return { anime, episodeNumbers, seasons };
}

/**
 * Walks up to 4 hops of PREQUEL/SEQUEL links via AniList so multi-season
 * franchises (S1 -> S2 -> S3 -> S4) appear together regardless of which season
 * was clicked. Results are cached in memory per franchise ID.
 */
export async function fetchAnimeSeasonChain(
  currentId: number,
  seedSeasons: AnimeSeasonItem[]
): Promise<AnimeSeasonItem[]> {
  const cached = seasonChainCache.get(currentId);
  if (cached) {
    return sortAnimeSeasonChain(cached, currentId);
  }

  const collected = new Map<number, AnimeSeasonItem>();
  for (const s of seedSeasons) {
    collected.set(s.id, s);
  }

  const expanded = new Set<number>([currentId]);
  let frontier = seedSeasons
    .filter((s) => s.id !== currentId && MAIN_CHAIN_RELATIONS.has(s.relationType))
    .map((s) => s.id);

  const chainGql = `
    query ($ids: [Int]) {
      Page(page: 1, perPage: 16) {
        media(id_in: $ids, type: ANIME, isAdult: false) {
          id
          relations {
            edges {
              relationType(version: 2)
              node {
                type
                isAdult
                ${ANILIST_MEDIA_FIELDS}
              }
            }
          }
        }
      }
    }
  `;

  for (let hop = 0; hop < 4 && frontier.length > 0; hop++) {
    const batch = frontier.filter((fid) => !expanded.has(fid)).slice(0, 10);
    if (batch.length === 0) break;
    batch.forEach((fid) => expanded.add(fid));

    const nextFrontier: number[] = [];
    try {
      const data = (await queryAniListDirect(chainGql, { ids: batch })) as {
        Page?: { media?: RawAniListMediaWithRelations[] };
      };
      for (const nodeMedia of data.Page?.media || []) {
        for (const edge of nodeMedia.relations?.edges || []) {
          if (
            !edge.node ||
            edge.node.type !== 'ANIME' ||
            edge.node.isAdult ||
            !edge.relationType ||
            !MAIN_CHAIN_RELATIONS.has(edge.relationType)
          ) {
            continue;
          }
          const mapped: AnimeSeasonItem = {
            ...mapAniListMedia(edge.node),
            relationType: edge.relationType,
          };
          if (!collected.has(mapped.id)) {
            collected.set(mapped.id, mapped);
          }
          if (!expanded.has(mapped.id)) {
            nextFrontier.push(mapped.id);
          }
        }
      }
    } catch {
      break;
    }
    frontier = nextFrontier;
  }

  const sorted = sortAnimeSeasonChain(Array.from(collected.values()), currentId);
  for (const item of sorted) {
    seasonChainCache.set(item.id, sorted);
  }
  return sorted;
}

interface CachedMappingEntry {
  tmdbId?: number | string | null;
  mediaType?: string | null;
  defaultSeason?: number | null;
  episodes?: Record<string, { seasonNumber?: number; episodeNumber?: number }>;
}

const mappingCache = new Map<number, CachedMappingEntry | null>();

async function fetchFallbackRelationsMapping(anilistId: number): Promise<CachedMappingEntry | null> {
  const endpoints = [
    `https://relations.yuna.moe/api/v2/ids?source=anilist&id=${anilistId}`,
    `https://arm.haglund.dev/api/v2/ids?source=anilist&id=${anilistId}`,
  ];
  for (const url of endpoints) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        themoviedb?: number | string | null;
        'themoviedb-season'?: number | null;
        media?: string | null;
      };
      if (json.themoviedb) {
        return {
          tmdbId: json.themoviedb,
          mediaType: json.media ?? null,
          defaultSeason: json['themoviedb-season'] ?? 1,
        };
      }
    } catch {
      // try next fallback ID resolver
    }
  }
  return null;
}

export async function resolveStaticMirrors(params: {
  anilistId?: number;
  episode: number;
  mode: AudioMode;
  format?: string | null;
}): Promise<StreamResolution> {
  if (!params.anilistId) {
    return {
      ok: false,
      message: 'Missing anime identifier for web stream mirrors.',
      sources: [],
      selected: null,
    };
  }

  let mapping: StaticEmbedMapping | null = null;
  try {
    let cached = mappingCache.get(params.anilistId);
    if (cached === undefined) {
      let hadNetworkSuccess = false;
      try {
        const res = await fetch(`https://api.ani.zip/mappings?anilist_id=${params.anilistId}`, {
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          hadNetworkSuccess = true;
          const json = (await res.json()) as {
            mappings?: { themoviedb_id?: number | string; type?: string };
            episodes?: Record<string, { seasonNumber?: number; episodeNumber?: number }>;
          };
          if (json.mappings?.themoviedb_id) {
            cached = {
              tmdbId: json.mappings.themoviedb_id,
              mediaType: json.mappings.type ?? null,
              episodes: json.episodes,
            };
          }
        }
      } catch {
        // fall through to secondary ID mapping resolvers
      }

      if (!cached?.tmdbId) {
        const fallback = await fetchFallbackRelationsMapping(params.anilistId);
        if (fallback?.tmdbId) {
          cached = {
            ...fallback,
            episodes: cached?.episodes,
          };
          hadNetworkSuccess = true;
        }
      }

      if (cached?.tmdbId) {
        mappingCache.set(params.anilistId, cached);
      } else if (hadNetworkSuccess) {
        mappingCache.set(params.anilistId, null);
        cached = null;
      }
    }

    if (cached?.tmdbId) {
      const epMeta = cached.episodes?.[String(params.episode)];
      mapping = {
        tmdbId: cached.tmdbId,
        mediaType: cached.mediaType ?? null,
        seasonNumber: epMeta?.seasonNumber ?? cached.defaultSeason ?? null,
        episodeNumber: epMeta?.episodeNumber ?? params.episode,
      };
    }
  } catch {
    mapping = null;
  }

  const sources = buildStaticEmbedSources({
    anilistId: params.anilistId,
    episode: params.episode,
    mode: params.mode,
    format: params.format,
    mapping,
  });

  return {
    ok: true,
    sources,
    selected: sources[0],
  };
}

export async function resolveStream(params: {
  anilistId?: number;
  format?: string | null;
  title: string;
  romaji?: string;
  episode: number;
  mode: AudioMode;
  quality: QualityPref;
  miruroId?: string | null;
}): Promise<StreamResolution> {
  if (isStaticHosting()) {
    return resolveStaticMirrors({
      anilistId: params.anilistId,
      episode: params.episode,
      mode: params.mode,
      format: params.format,
    });
  }

  const qs = new URLSearchParams({
    title: params.title,
    ep: String(params.episode),
    mode: params.mode,
    quality: params.quality,
  });
  if (params.romaji) qs.set('romaji', params.romaji);
  if (params.miruroId) qs.set('miruroId', params.miruroId);

  try {
    const res = await fetch(`${getApiBase()}/api/stream?${qs.toString()}`);
    if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
      return (await res.json()) as StreamResolution;
    }
    if (res.headers.get('content-type')?.includes('application/json')) {
      return (await res.json()) as StreamResolution;
    }
  } catch {
    // static hosting or unreachable proxy -> fall back to built-in web mirrors
  }

  return resolveStaticMirrors({
    anilistId: params.anilistId,
    episode: params.episode,
    mode: params.mode,
    format: params.format,
  });
}

export async function fetchAniSkip(malId: number | null, episode: number): Promise<SkipInterval[]> {
  if (!malId) return [];
  try {
    const url = isStaticHosting()
      ? `${ANISKIP_ENDPOINT}/${malId}/${episode}?types=op&types=ed&types=recap&episodeLength=1440`
      : `${getApiBase()}/api/aniskip/${malId}/${episode}`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const payload = await res.json();
    return parseAniSkipIntervals(payload);
  } catch {
    return [];
  }
}

export async function fetchSchedule(query = ''): Promise<ScheduleItem[]> {
  if (!isStaticHosting()) {
    try {
      const qs = query ? `?q=${encodeURIComponent(query)}` : '';
      const res = await fetch(`${getApiBase()}/api/schedule${qs}`);
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = (await res.json()) as { items: ScheduleItem[] };
        return data.items || [];
      }
    } catch {
      // fall through to AniList airingSchedules CORS query
    }
  }

  try {
    const gql = `
      query {
        Page(page: 1, perPage: 36) {
          airingSchedules(notYetAired: true, sort: TIME) {
            episode
            airingAt
            media {
              id
              isAdult
              title { english romaji }
              status
              seasonYear
            }
          }
        }
      }
    `;
    const data = (await queryAniListDirect(gql, {})) as {
      Page: {
        airingSchedules: Array<{
          episode: number;
          airingAt: number;
          media?: {
            id: number;
            isAdult?: boolean;
            title: { english: string | null; romaji: string };
            status: string;
            seasonYear: number | null;
          };
        }>;
      };
    };
    const needle = query.trim().toLowerCase();
    return (data.Page.airingSchedules || [])
      .filter((row) => row.media && !row.media.isAdult)
      .filter((row) => {
        if (!needle) return true;
        const eng = (row.media?.title.english || '').toLowerCase();
        const rom = (row.media?.title.romaji || '').toLowerCase();
        return eng.includes(needle) || rom.includes(needle);
      })
      .map((row) => ({
        id: String(row.media!.id),
        title: row.media!.title.english || row.media!.title.romaji,
        route: '',
        status: row.media!.status,
        year: row.media!.seasonYear,
        nextSubEpisode: row.episode,
        nextSubTime: new Date(row.airingAt * 1000).toISOString(),
      }));
  } catch {
    return [];
  }
}

export async function loadHistory(): Promise<HistoryEntry[]> {
  if (!isStaticHosting()) {
    try {
      const res = await fetch(`${getApiBase()}/api/history`);
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = (await res.json()) as { items: HistoryEntry[] };
        if (Array.isArray(data.items) && data.items.length > 0) {
          localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(data.items));
          return data.items;
        }
      }
    } catch {
      // fallback to localStorage
    }
  }
  try {
    const raw = localStorage.getItem(LOCAL_HISTORY_KEY);
    return raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export async function saveHistoryEntry(entry: HistoryEntry): Promise<HistoryEntry[]> {
  let nextLocal: HistoryEntry[] = [entry];
  try {
    const existingRaw = localStorage.getItem(LOCAL_HISTORY_KEY);
    const existing = existingRaw ? (JSON.parse(existingRaw) as HistoryEntry[]) : [];
    nextLocal = [entry, ...existing.filter((i) => i.anilistId !== entry.anilistId)].slice(0, 100);
    localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(nextLocal));
  } catch {
    // ignore storage errors
  }

  if (!isStaticHosting()) {
    try {
      const res = await fetch(`${getApiBase()}/api/history`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry),
      });
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = (await res.json()) as { items: HistoryEntry[] };
        return data.items;
      }
    } catch {
      // fallback to localStorage
    }
  }
  return nextLocal;
}

export async function removeHistoryEntry(anilistId?: number): Promise<HistoryEntry[]> {
  let nextLocal: HistoryEntry[] = [];
  try {
    if (anilistId === undefined) {
      localStorage.removeItem(LOCAL_HISTORY_KEY);
    } else {
      const existingRaw = localStorage.getItem(LOCAL_HISTORY_KEY);
      const existing = existingRaw ? (JSON.parse(existingRaw) as HistoryEntry[]) : [];
      nextLocal = existing.filter((i) => i.anilistId !== anilistId);
      localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(nextLocal));
    }
  } catch {
    // ignore
  }

  if (!isStaticHosting()) {
    try {
      const url =
        anilistId !== undefined
          ? `${getApiBase()}/api/history/${anilistId}`
          : `${getApiBase()}/api/history`;
      const res = await fetch(url, { method: 'DELETE' });
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = (await res.json()) as { items: HistoryEntry[] };
        return data.items;
      }
    } catch {
      // fallback to localStorage
    }
  }
  return nextLocal;
}
