import type {
  AnimeItem,
  AudioMode,
  CatalogTab,
  HistoryEntry,
  PlayerBackend,
  QualityPref,
  ScheduleItem,
  SkipInterval,
  StreamResolution,
} from '../types/anime';
import { parseAniSkipIntervals } from '../utils/aniCore';

interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

let cachedTauriProxyBase: string | null = null;

export async function getHlsProxyBaseUrl(): Promise<string> {
  if (!isTauriDesktop()) return '/api/hls-proxy';
  if (cachedTauriProxyBase) return cachedTauriProxyBase;
  cachedTauriProxyBase = await tauriInvoke<string>('get_hls_proxy_url');
  return cachedTauriProxyBase;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const win = window as unknown as { __TAURI_INTERNALS__: TauriInternals };
  return win.__TAURI_INTERNALS__.invoke<T>(cmd, args);
}

const LOCAL_HISTORY_KEY = 'anigruv-history-v1';

export async function fetchCatalog(tab: CatalogTab, page = 1): Promise<AnimeItem[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<AnimeItem[]>('fetch_catalog', { tab, page });
  }
  const res = await fetch(`/api/catalog?tab=${encodeURIComponent(tab)}&page=${page}`);
  if (!res.ok) throw new Error('Failed to load anime catalog');
  const data = (await res.json()) as { items: AnimeItem[] };
  return data.items || [];
}

export async function searchAnime(query: string): Promise<AnimeItem[]> {
  if (!query.trim()) return [];
  if (isTauriDesktop()) {
    return tauriInvoke<AnimeItem[]>('search_anime', { query });
  }
  const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
  if (!res.ok) throw new Error('Search request failed');
  const data = (await res.json()) as { items: AnimeItem[] };
  return data.items || [];
}

export async function fetchAnimeDetail(id: number): Promise<{ anime: AnimeItem; episodeNumbers: number[] }> {
  if (isTauriDesktop()) {
    return tauriInvoke<{ anime: AnimeItem; episodeNumbers: number[] }>('fetch_anime_detail', { id });
  }
  const res = await fetch(`/api/anime/${id}`);
  if (!res.ok) throw new Error('Failed to fetch anime details');
  return (await res.json()) as { anime: AnimeItem; episodeNumbers: number[] };
}

export async function resolveStream(params: {
  title: string;
  romaji?: string;
  episode: number;
  mode: AudioMode;
  quality: QualityPref;
  miruroId?: string | null;
}): Promise<StreamResolution> {
  if (isTauriDesktop()) {
    return tauriInvoke<StreamResolution>('resolve_stream', {
      title: params.title,
      romaji: params.romaji ?? null,
      episode: String(params.episode),
      mode: params.mode,
      quality: params.quality,
      miruroId: params.miruroId ?? null,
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
  const res = await fetch(`/api/stream?${qs.toString()}`);
  if (!res.ok) throw new Error('Stream resolution failed');
  return (await res.json()) as StreamResolution;
}

export async function fetchAniSkip(malId: number | null, episode: number): Promise<SkipInterval[]> {
  if (!malId) return [];
  try {
    if (isTauriDesktop()) {
      const payload = await tauriInvoke<unknown>('fetch_aniskip', { malId, episode });
      return parseAniSkipIntervals(payload);
    }
    const res = await fetch(`/api/aniskip/${malId}/${episode}`);
    if (!res.ok) return [];
    const payload = await res.json();
    return parseAniSkipIntervals(payload);
  } catch {
    return [];
  }
}

export async function fetchSchedule(query = ''): Promise<ScheduleItem[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<ScheduleItem[]>('fetch_schedule', { query });
  }
  const qs = query ? `?q=${encodeURIComponent(query)}` : '';
  const res = await fetch(`/api/schedule${qs}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { items: ScheduleItem[] };
  return data.items || [];
}

export async function loadHistory(): Promise<HistoryEntry[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<HistoryEntry[]>('get_watch_history');
  }
  try {
    const res = await fetch('/api/history');
    if (res.ok) {
      const data = (await res.json()) as { items: HistoryEntry[] };
      if (Array.isArray(data.items) && data.items.length > 0) {
        localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(data.items));
        return data.items;
      }
    }
  } catch {
    // fallback to localStorage
  }
  try {
    const raw = localStorage.getItem(LOCAL_HISTORY_KEY);
    return raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export async function saveHistoryEntry(entry: HistoryEntry): Promise<HistoryEntry[]> {
  try {
    const existingRaw = localStorage.getItem(LOCAL_HISTORY_KEY);
    const existing = existingRaw ? (JSON.parse(existingRaw) as HistoryEntry[]) : [];
    const nextLocal = [entry, ...existing.filter((i) => i.anilistId !== entry.anilistId)].slice(0, 100);
    localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(nextLocal));
  } catch {
    // ignore storage errors
  }

  if (isTauriDesktop()) {
    return tauriInvoke<HistoryEntry[]>('save_watch_history', { entry });
  }
  const res = await fetch('/api/history', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  });
  if (res.ok) {
    const data = (await res.json()) as { items: HistoryEntry[] };
    return data.items;
  }
  return [];
}

export async function removeHistoryEntry(anilistId?: number): Promise<HistoryEntry[]> {
  try {
    if (anilistId === undefined) {
      localStorage.removeItem(LOCAL_HISTORY_KEY);
    } else {
      const existingRaw = localStorage.getItem(LOCAL_HISTORY_KEY);
      const existing = existingRaw ? (JSON.parse(existingRaw) as HistoryEntry[]) : [];
      localStorage.setItem(
        LOCAL_HISTORY_KEY,
        JSON.stringify(existing.filter((i) => i.anilistId !== anilistId))
      );
    }
  } catch {
    // ignore
  }

  if (isTauriDesktop()) {
    return tauriInvoke<HistoryEntry[]>('delete_watch_history', { anilistId: anilistId ?? null });
  }
  const url = anilistId !== undefined ? `/api/history/${anilistId}` : '/api/history';
  const res = await fetch(url, { method: 'DELETE' });
  if (res.ok) {
    const data = (await res.json()) as { items: HistoryEntry[] };
    return data.items;
  }
  return [];
}

export async function launchDesktopPlayer(params: {
  playerKind: PlayerBackend;
  title: string;
  episode: number;
  streamUrl: string;
  referer: string;
  origin: string;
  subtitleUrl?: string;
  audioUrl?: string;
  extraFlags?: string;
}): Promise<string> {
  if (!isTauriDesktop()) {
    throw new Error('External player launching requires the Windows/Linux Rust desktop build.');
  }
  return tauriInvoke<string>('launch_external_player', {
    playerKind: params.playerKind,
    title: params.title,
    episode: params.episode,
    streamUrl: params.streamUrl,
    referer: params.referer,
    origin: params.origin,
    subtitleUrl: params.subtitleUrl ?? null,
    audioUrl: params.audioUrl ?? null,
    extraFlags: params.extraFlags ?? null,
  });
}

export interface DetectedTools {
  platform: string;
  hasMpv: boolean;
  hasVlc: boolean;
  hasYtDlp: boolean;
  hasFfmpeg: boolean;
}

export async function detectDesktopTools(): Promise<DetectedTools | null> {
  if (!isTauriDesktop()) return null;
  return tauriInvoke<DetectedTools>('detect_installed_tools');
}
