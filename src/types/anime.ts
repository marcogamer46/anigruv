export type ThemeMode = 'dark' | 'light';
export type AudioMode = 'sub' | 'dub';
export type QualityPref = 'best' | '1080p' | '720p' | '480p' | '360p';
export type CatalogTab = 'trending' | 'popular' | 'airing';
export type NavView = 'discover' | 'history' | 'schedule' | 'settings';

export interface AnimeTitle {
  english: string | null;
  romaji: string;
  native?: string | null;
}

export interface AiringInfo {
  episode: number;
  timeUntilAiring: number;
  airingAt: number;
}

export interface AnimeItem {
  id: number; // AniList ID
  malId: number | null;
  miruroId?: string | null;
  title: AnimeTitle;
  displayTitle: string;
  coverImage: string;
  bannerImage: string | null;
  description: string;
  episodes: number | null;
  duration: number | null;
  status: string;
  seasonYear: number | null;
  season: string | null;
  format: string | null;
  averageScore: number | null;
  genres: string[];
  nextAiringEpisode: AiringInfo | null;
  trailerUrl: string | null;
  trailerThumbnail: string | null;
}

export interface AnimeSeasonItem extends AnimeItem {
  relationType: string;
}

export interface SubtitleTrack {
  label: string;
  url: string;
  isDefault?: boolean;
}

export interface StreamSource {
  quality: string;
  server: string;
  url: string;
  referer: string;
  origin: string;
  isHls: boolean;
  isEmbed?: boolean;
  sandboxSafe?: boolean;
  downloadable?: boolean;
  downloadUrl?: string;
  audioUrl?: string;
  subtitleUrl?: string;
  subtitles?: SubtitleTrack[];
}

export interface StreamResolution {
  ok: boolean;
  message?: string;
  supportsDownload?: boolean;
  sources: StreamSource[];
  selected: StreamSource | null;
  skipIntervals?: SkipInterval[];
}

export interface SkipInterval {
  skipType: 'op' | 'ed' | 'recap' | 'mixed-op' | 'mixed-ed';
  startTime: number;
  endTime: number;
  episodeLength: number;
}

export interface HistoryEntry {
  anilistId: number;
  malId: number | null;
  title: string;
  coverImage: string;
  episode: number;
  totalEpisodes: number | null;
  mode: AudioMode;
  progressSeconds: number;
  durationSeconds: number;
  updatedAt: string;
}

export interface ScheduleItem {
  id: string;
  title: string;
  route: string;
  status: string;
  year: number | null;
  airingDay?: string;
  nextSubEpisode?: number;
  nextSubTime?: string;
  nextDubEpisode?: number;
  nextDubTime?: string;
}

export interface PageInfo {
  currentPage: number;
  hasNextPage: boolean;
  lastPage: number;
  total?: number;
}

export interface CatalogPageResult {
  items: AnimeItem[];
  pageInfo: PageInfo;
}

export interface AppSettings {
  mode: AudioMode;
  quality: QualityPref;
  autoSkipIntro: boolean;
  autoNextEpisode: boolean;
  adBlockEnabled: boolean;
  adBlockStrictApplied?: boolean;
  adBlockDefaultOffApplied?: boolean;
  modeDefaultSubApplied?: boolean;
  streamServerUrl: string;
}

