import type { AudioMode, PlayerBackend, QualityPref, SkipInterval, StreamSource } from '../types/anime';

/**
 * Resolves a possibly relative or protocol-relative URL against a base HLS playlist URL,
 * matching ani-cli's `miruro_m3u8` normalization behavior.
 */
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

/**
 * Parses an HLS master playlist (#EXTM3U) into sorted quality variants and optional separate audio URI.
 */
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

/**
 * Selects the best matching stream source given a user quality preference ('best', '1080p', '720p', etc.).
 */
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

export function formatCountdownSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'Airing now';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

export function buildMpvCommand(opts: {
  title: string;
  episode: number;
  source?: StreamSource | null;
  player?: PlayerBackend;
  mode?: AudioMode;
  quality?: QualityPref;
  extraFlags?: string;
}): string {
  const safeTitle = `${opts.title} Episode ${opts.episode}`.replace(/"/g, '\\"');
  if (!opts.source) {
    const modeFlag = opts.mode === 'dub' ? ' --dub' : '';
    const qFlag = opts.quality && opts.quality !== 'best' ? ` -q ${opts.quality}` : '';
    const vlcFlag = opts.player === 'vlc' ? ' -v' : '';
    return `ani-cli${vlcFlag}${modeFlag}${qFlag} -e ${opts.episode} "${opts.title.replace(/"/g, '\\"')}"`;
  }

  if (opts.player === 'vlc') {
    const refr = opts.source.referer ? ` --http-referrer="${opts.source.referer}"` : '';
    const sub = opts.source.subtitleUrl ? ` ":input-slave=${opts.source.subtitleUrl}"` : '';
    return `vlc${refr} --play-and-exit --meta-title="${safeTitle}" "${opts.source.url}"${sub}`;
  }

  const parts = ['mpv'];
  if (opts.source.referer) parts.push(`--referrer="${opts.source.referer}"`);
  if (opts.source.origin) parts.push(`--http-header-fields="Origin: ${opts.source.origin}"`);
  if (opts.source.isHls && !opts.source.subtitleUrl) parts.push('--demuxer-lavf-format=hls');
  if (opts.source.audioUrl) parts.push(`--audio-file="${opts.source.audioUrl}"`);
  if (opts.source.subtitleUrl) parts.push(`--sub-file="${opts.source.subtitleUrl}"`);
  if (opts.extraFlags?.trim()) parts.push(opts.extraFlags.trim());
  parts.push(`--force-media-title="${safeTitle}"`);
  parts.push(`"${opts.source.url}"`);
  return parts.join(' ');
}

export function parseAniSkipIntervals(payload: unknown): SkipInterval[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = payload as { found?: boolean; results?: Array<{ skipType?: string; interval?: { startTime?: number; endTime?: number }; episodeLength?: number }> };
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
