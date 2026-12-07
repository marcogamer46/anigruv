import type { AudioMode, QualityPref, SkipInterval, StreamSource } from '../types/anime';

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
