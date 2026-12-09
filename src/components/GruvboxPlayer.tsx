import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FastForward,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  ShieldOff,
  Subtitles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AnimeItem,
  AudioMode,
  QualityPref,
  SkipInterval,
  StreamResolution,
  StreamSource,
} from '../types/anime';
import {
  fetchAniSkip,
  getDownloadBaseUrl,
  getHlsProxyBaseUrl,
  resolveStaticMirrors,
  resolveStream,
} from '../services/api';
import {
  buildEpisodeDownloadFilename,
  clampSeekTime,
  cleanCueText,
  filterStreamSourcesForAdBlock,
  formatPlayerTime,
  getActiveSkipInterval,
  isDownloadSupportedForSource,
  selectStreamQuality,
} from '../utils/aniCore';
import { AdSlot } from './AdSlot';

interface GruvboxPlayerProps {
  anime: AnimeItem;
  episode: number;
  totalEpisodes: number;
  mode: AudioMode;
  quality: QualityPref;
  initialTime?: number;
  autoSkipIntro: boolean;
  autoNextEpisode: boolean;
  adBlockEnabled: boolean;
  onChangeEpisode: (ep: number) => void;
  onChangeMode: (mode: AudioMode) => void;
  onChangeQuality: (quality: QualityPref) => void;
  onToggleAdBlock: () => void;
  onSaveProgress: (episode: number, progressSeconds: number, durationSeconds: number) => void;
  onBack: () => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

export function GruvboxPlayer({
  anime,
  episode,
  totalEpisodes,
  mode,
  quality,
  initialTime = 0,
  autoSkipIntro,
  autoNextEpisode,
  adBlockEnabled,
  onChangeEpisode,
  onChangeMode,
  onChangeQuality,
  onToggleAdBlock,
  onSaveProgress,
  onBack,
}: GruvboxPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackElRef = useRef<HTMLTrackElement>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [resolution, setResolution] = useState<StreamResolution | null>(null);
  const [activeSource, setActiveSource] = useState<StreamSource | null>(null);
  const [selectedSubUrl, setSelectedSubUrl] = useState<string>('');
  const [activeCues, setActiveCues] = useState<string[]>([]);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [useTrailerView, setUseTrailerView] = useState(false);
  const [loadingStream, setLoadingStream] = useState(true);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [skipIntervals, setSkipIntervals] = useState<SkipInterval[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [downloadState, setDownloadState] = useState<'idle' | 'preparing' | 'started'>('idle');
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const hlsProxyBase = getHlsProxyBaseUrl();
  const downloadBaseUrl = getDownloadBaseUrl();
  const [seekCue, setSeekCue] = useState<{ side: 'left' | 'right'; seconds: number; key: number } | null>(null);
  const seekCueTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideControlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const downloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedBucketRef = useRef<number>(-1);
  const restoredInitialRef = useRef<boolean>(false);
  const autoSkippedKeysRef = useRef<Set<string>>(new Set());
  const adBlockRef = useRef<boolean>(adBlockEnabled);
  adBlockRef.current = adBlockEnabled;

  const visibleSources = useMemo(
    () => filterStreamSourcesForAdBlock(resolution?.sources ?? [], adBlockEnabled),
    [resolution?.sources, adBlockEnabled]
  );

  const canDownload = useMemo(
    () =>
      isDownloadSupportedForSource(activeSource, {
        resolutionSupportsDownload: resolution?.supportsDownload,
        hasDownloadProxy: Boolean(downloadBaseUrl),
      }),
    [activeSource, downloadBaseUrl, resolution?.supportsDownload]
  );

  const activeSkip = useMemo(
    () => getActiveSkipInterval(skipIntervals, currentTime),
    [skipIntervals, currentTime]
  );

  // Resolve episode stream & AniSkip intervals directly on open / episode change
  useEffect(() => {
    let cancelled = false;
    setLoadingStream(true);
    setStreamError(null);
    setUseTrailerView(false);
    setActiveCues([]);
    setControlsVisible(true);
    setCurrentTime(initialTime);
    lastSavedBucketRef.current = -1;
    restoredInitialRef.current = false;
    autoSkippedKeysRef.current.clear();

    Promise.all([
      resolveStream({
        anilistId: anime.id,
        format: anime.format,
        title: anime.displayTitle,
        romaji: anime.title.romaji,
        episode,
        mode,
        quality,
        miruroId: anime.miruroId,
      }),
      fetchAniSkip(anime.malId, episode),
    ])
      .then(([streamRes, aniSkips]) => {
        if (cancelled) return;
        setResolution(streamRes);

        const mergedSkips =
          aniSkips.length > 0
            ? aniSkips
            : streamRes.skipIntervals ?? [];
        setSkipIntervals(mergedSkips);

        if (streamRes.ok && streamRes.selected) {
          const pool = filterStreamSourcesForAdBlock(streamRes.sources, adBlockRef.current);
          if (pool.length > 0) {
            const first = pool[0];
            const picked = first.isEmbed
              ? first
              : selectStreamQuality(pool, quality) || first;
            setActiveSource(picked);
            setSelectedSubUrl(picked.subtitleUrl || '');
            setStreamError(null);
          } else {
            setActiveSource(null);
            setSelectedSubUrl('');
            setStreamError(
              'Zero-Popup Safe Mode is active, and no sandbox-compatible mirror was mapped for this title. Turn AdBlock Off to allow external mirrors (VidNest/VidLink), or set an AniGruv Stream Server.'
            );
          }
        } else {
          setActiveSource(null);
          setSelectedSubUrl('');
          setStreamError(streamRes.message || 'Could not load this episode stream.');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setStreamError((err as Error).message || 'Failed to load episode.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingStream(false);
      });

    return () => {
      cancelled = true;
    };
  }, [anime.id, anime.displayTitle, anime.title.romaji, anime.malId, anime.miruroId, anime.format, episode, mode, quality, reloadNonce]);

  const handleToggleAdBlockSwitch = useCallback(() => {
    const nextEnabled = !adBlockEnabled;
    onToggleAdBlock();
    if (resolution?.sources?.length) {
      const nextPool = filterStreamSourcesForAdBlock(resolution.sources, nextEnabled);
      if (nextPool.length > 0) {
        setUseTrailerView(false);
        setStreamError(null);
        const first = nextPool[0];
        const picked = first.isEmbed
          ? first
          : selectStreamQuality(nextPool, quality) || first;
        setActiveSource(picked);
      } else if (nextEnabled) {
        setActiveSource(null);
        setStreamError(
          'Zero-Popup Safe Mode is active, and no sandbox-compatible mirror was mapped for this title. Turn AdBlock Off to allow external mirrors (VidNest/VidLink), or set an AniGruv Stream Server.'
        );
      }
    }
  }, [adBlockEnabled, onToggleAdBlock, quality, resolution?.sources]);

  const handleLoadMirrors = useCallback(async () => {
    setLoadingStream(true);
    setStreamError(null);
    setUseTrailerView(false);
    try {
      const mirrorRes = await resolveStaticMirrors({
        anilistId: anime.id,
        episode,
        mode,
        format: anime.format,
      });
      if (mirrorRes.ok && mirrorRes.selected) {
        const pool = filterStreamSourcesForAdBlock(mirrorRes.sources, adBlockRef.current);
        setResolution(mirrorRes);
        if (pool.length > 0) {
          setActiveSource(pool[0]);
        } else {
          setActiveSource(null);
          setStreamError(
            'Zero-Popup Safe Mode is active, and no sandbox-compatible mirror was mapped for this title. Turn AdBlock Off to allow external mirrors (VidNest/VidLink).'
          );
        }
      } else {
        setStreamError(mirrorRes.message || 'No web mirrors available.');
      }
    } finally {
      setLoadingStream(false);
    }
  }, [anime.format, anime.id, episode, mode]);

  // Switch quality variant directly if sources already loaded
  const handleSelectQuality = (nextQuality: QualityPref) => {
    onChangeQuality(nextQuality);
    if (resolution?.sources?.length) {
      const picked = selectStreamQuality(resolution.sources, nextQuality);
      if (picked) setActiveSource(picked);
    }
  };

  useEffect(() => {
    setDownloadState('idle');
    setDownloadError(null);
  }, [anime.id, episode, mode, activeSource?.url]);

  const triggerNativeDownload = useCallback((href: string, filename: string) => {
    const link = document.createElement('a');
    link.href = href;
    link.download = filename;
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }, []);

  const handleDownloadEpisode = useCallback(async () => {
    if (!activeSource || !canDownload || downloadState === 'preparing') return;
    const filename = buildEpisodeDownloadFilename(
      anime.displayTitle,
      episode,
      mode,
      activeSource.quality || quality
    );

    if (activeSource.downloadUrl) {
      setDownloadError(null);
      triggerNativeDownload(activeSource.downloadUrl, filename);
      setDownloadState('started');
      if (downloadTimerRef.current) clearTimeout(downloadTimerRef.current);
      downloadTimerRef.current = setTimeout(() => setDownloadState('idle'), 2500);
      return;
    }

    if (!downloadBaseUrl) {
      if (!activeSource.isHls && !activeSource.isEmbed) {
        triggerNativeDownload(activeSource.url, filename);
      }
      return;
    }

    const params = new URLSearchParams({
      url: activeSource.url,
      referer: activeSource.referer || '',
      origin: activeSource.origin || '',
      filename,
    });
    const downloadUrl = `${downloadBaseUrl}?${params.toString()}`;

    setDownloadState('preparing');
    setDownloadError(null);

    try {
      const probeRes = await fetch(`${downloadUrl}&probe=1`);
      const probeJson = (await probeRes.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        format?: 'mp4' | 'ts';
      };
      if (!probeRes.ok || !probeJson.ok) {
        throw new Error(probeJson.error || 'Server could not prepare this download.');
      }
      const ext = probeJson.format === 'ts' ? 'ts' : 'mp4';
      const resolvedFilename = buildEpisodeDownloadFilename(
        anime.displayTitle,
        episode,
        mode,
        activeSource.quality || quality,
        ext
      );
      triggerNativeDownload(downloadUrl, resolvedFilename);
      setDownloadState('started');
      if (downloadTimerRef.current) clearTimeout(downloadTimerRef.current);
      downloadTimerRef.current = setTimeout(() => setDownloadState('idle'), 2500);
    } catch (err) {
      setDownloadState('idle');
      setDownloadError((err as Error).message || 'Download unavailable for this episode.');
    }
  }, [
    activeSource,
    anime.displayTitle,
    canDownload,
    downloadBaseUrl,
    downloadState,
    episode,
    mode,
    quality,
    triggerNativeDownload,
  ]);

  // Wire Hls.js or native video playback when activeSource changes
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeSource || activeSource.isEmbed) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const playbackUrl =
      activeSource.isHls && hlsProxyBase
        ? `${hlsProxyBase}?${new URLSearchParams({
            url: activeSource.url,
            referer: activeSource.referer || '',
            origin: activeSource.origin || '',
          }).toString()}`
        : activeSource.url;

    if (activeSource.isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
      });
      hlsRef.current = hls;
      hls.loadSource(playbackUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          setStreamError('Stream playback interrupted. Try retrying or switching Sub/Dub.');
        }
      });
    } else {
      video.src = playbackUrl;
      video.play().catch(() => {});
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [activeSource, hlsProxyBase]);

  // Save initial watch history entry only if no resume timestamp was provided
  useEffect(() => {
    if (initialTime <= 0) {
      onSaveProgress(episode, 0, duration || 1440);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anime.id, episode]);

  // Auto-skip each OP/ED once if enabled (so manual -10s rewind is never undone)
  useEffect(() => {
    if (autoSkipIntro && activeSkip && videoRef.current) {
      const segKey = `${activeSkip.skipType}-${activeSkip.startTime}`;
      if (!autoSkippedKeysRef.current.has(segKey)) {
        autoSkippedKeysRef.current.add(segKey);
        videoRef.current.currentTime = activeSkip.endTime;
      }
    }
  }, [autoSkipIntro, activeSkip]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, []);

  const seekBy = useCallback((delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    const next = clampSeekTime(video.currentTime, delta, video.duration);
    video.currentTime = next;
    setCurrentTime(next);

    const side: 'left' | 'right' = delta < 0 ? 'left' : 'right';
    setSeekCue((prev) => {
      const sameSide = prev && prev.side === side;
      return {
        side,
        seconds: (sameSide ? prev.seconds : 0) + Math.abs(delta),
        key: Date.now(),
      };
    });
    if (seekCueTimerRef.current) clearTimeout(seekCueTimerRef.current);
    seekCueTimerRef.current = setTimeout(() => {
      setSeekCue(null);
    }, 750);
  }, []);

  const showControlsTemporarily = useCallback(() => {
    setControlsVisible(true);
    if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
    if (isPlaying) {
      hideControlsTimerRef.current = setTimeout(() => {
        setControlsVisible(false);
      }, 2400);
    }
  }, [isPlaying]);

  useEffect(() => {
    if (!isPlaying) {
      setControlsVisible(true);
      if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
    } else {
      showControlsTemporarily();
    }
  }, [isPlaying, showControlsTemporarily]);

  useEffect(() => {
    return () => {
      if (seekCueTimerRef.current) clearTimeout(seekCueTimerRef.current);
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
      if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
      if (downloadTimerRef.current) clearTimeout(downloadTimerRef.current);
    };
  }, []);

  const handleVideoSurfaceClick = useCallback(
    (e: React.MouseEvent<HTMLVideoElement>) => {
      if (e.detail >= 2) {
        if (clickTimerRef.current) {
          clearTimeout(clickTimerRef.current);
          clickTimerRef.current = null;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        const isLeftHalf = e.clientX - rect.left < rect.width / 2;
        seekBy(isLeftHalf ? -10 : 10);
        return;
      }
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
      clickTimerRef.current = setTimeout(() => {
        togglePlay();
        clickTimerRef.current = null;
      }, 180);
    },
    [seekBy, togglePlay]
  );

  const handleSkipInterval = useCallback(() => {
    if (!activeSkip || !videoRef.current) return;
    videoRef.current.currentTime = activeSkip.endTime;
  }, [activeSkip]);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
      setIsMaximized(false);
      return;
    }
    if (isMaximized) {
      setIsMaximized(false);
      return;
    }
    if (document.fullscreenEnabled !== false && typeof el.requestFullscreen === 'function') {
      el.requestFullscreen()
        .then(() => setIsMaximized(false))
        .catch(() => setIsMaximized(true));
    } else {
      setIsMaximized(true);
    }
  }, [isMaximized]);

  useEffect(() => {
    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (active) setIsMaximized(false);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'Escape' && isMaximized) {
        e.preventDefault();
        setIsMaximized(false);
      } else if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
        e.preventDefault();
        seekBy(10);
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        seekBy(-10);
      } else if (e.key.toLowerCase() === 'm') {
        setMuted((prev) => {
          if (videoRef.current) videoRef.current.muted = !prev;
          return !prev;
        });
      } else if (e.key.toLowerCase() === 'f') {
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 's' && activeSkip) {
        handleSkipInterval();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSkip, handleSkipInterval, isMaximized, seekBy, toggleFullscreen, togglePlay]);

  const handlePiP = async () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // PiP unsupported
    }
  };

  const proxiedSubtitleUrl = useMemo(() => {
    if (!selectedSubUrl || !hlsProxyBase) return '';
    return `${hlsProxyBase}?${new URLSearchParams({
      url: selectedSubUrl,
      referer: activeSource?.referer || 'https://megaplay.buzz/',
      origin: activeSource?.origin || 'https://megaplay.buzz',
    }).toString()}`;
  }, [selectedSubUrl, activeSource?.referer, activeSource?.origin, hlsProxyBase]);

  // Sync WebVTT track into custom shadow-only overlay (suppresses native browser black box)
  const syncActiveCues = useCallback(() => {
    const track = trackElRef.current?.track || videoRef.current?.textTracks?.[0];
    if (!track || !proxiedSubtitleUrl) {
      setActiveCues([]);
      return;
    }
    if (track.mode !== 'hidden') {
      track.mode = 'hidden';
    }
    const list = track.activeCues;
    if (!list || list.length === 0) {
      setActiveCues([]);
      return;
    }
    const lines: string[] = [];
    for (let i = 0; i < list.length; i++) {
      const cue = list[i] as VTTCue;
      const cleaned = cleanCueText(cue.text || '');
      if (cleaned) lines.push(cleaned);
    }
    setActiveCues(lines);
  }, [proxiedSubtitleUrl]);

  useEffect(() => {
    const video = videoRef.current;
    const track = trackElRef.current?.track || video?.textTracks?.[0];
    if (!track || !proxiedSubtitleUrl) {
      setActiveCues([]);
      return;
    }
    track.mode = 'hidden';
    const onCueChange = () => syncActiveCues();
    track.addEventListener('cuechange', onCueChange);
    syncActiveCues();
    return () => {
      track.removeEventListener('cuechange', onCueChange);
    };
  }, [proxiedSubtitleUrl, activeSource, syncActiveCues]);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const availableSubtitles = activeSource?.subtitles || [];
  const availableQualities = useMemo(() => {
    const list = resolution?.sources?.map((s) => s.quality) || [];
    return list.length > 0 ? Array.from(new Set(list)) : ['best', '1080p', '720p', '480p'];
  }, [resolution]);

  return (
    <section aria-label="Video player workspace" className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Top Workspace Action Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)] text-[var(--gb-fg0)] hover:bg-[var(--gb-bg2)] transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back</span>
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-lg sm:text-xl font-bold text-[var(--gb-fg0)] truncate">
              {anime.displayTitle}
            </h1>
            <p className="text-xs text-[var(--gb-fg4)] tabular-nums">
              Episode {episode} of {totalEpisodes} · {mode.toUpperCase()} · {activeSource?.quality || quality}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={episode <= 1}
            onClick={() => onChangeEpisode(episode - 1)}
            aria-label="Previous episode"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)] text-[var(--gb-fg0)] hover:bg-[var(--gb-bg2)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Prev</span>
          </button>
          <button
            type="button"
            disabled={episode >= totalEpisodes}
            onClick={() => onChangeEpisode(episode + 1)}
            aria-label="Next episode"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)] text-[var(--gb-fg0)] hover:bg-[var(--gb-bg2)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <span>Next</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Split: Player Viewport + Episode Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-9 space-y-4">
          <div
            ref={containerRef}
            onMouseMove={showControlsTemporarily}
            onMouseLeave={() => {
              if (isPlaying) {
                if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
                hideControlsTimerRef.current = setTimeout(() => setControlsVisible(false), 350);
              }
            }}
            className={
              isMaximized
                ? 'fixed inset-0 z-50 w-screen h-screen overflow-hidden bg-black text-[#ebdbb2]'
                : 'relative w-full aspect-video rounded-xl overflow-hidden border border-[var(--gb-border)] bg-[#1d2021] text-[#ebdbb2]'
            }
          >
            {isMaximized && (
              <button
                type="button"
                onClick={() => setIsMaximized(false)}
                aria-label="Exit maximized window"
                className="absolute top-3 right-3 z-30 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#504945] bg-[#1d2021]/90 text-[#fbf1c7] hover:bg-[#3c3836] backdrop-blur-sm cursor-pointer"
              >
                <Minimize className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Restore</span>
              </button>
            )}
            {useTrailerView && anime.trailerUrl ? (
              <iframe
                key={`trailer::${adBlockEnabled ? 'sb' : 'open'}`}
                title={`${anime.displayTitle} official trailer`}
                src={anime.trailerUrl}
                className="w-full h-full border-0"
                allowFullScreen
                allow="autoplay *; fullscreen *; picture-in-picture *; encrypted-media *"
                sandbox={
                  adBlockEnabled
                    ? 'allow-scripts allow-same-origin allow-presentation'
                    : undefined
                }
              />
            ) : activeSource?.isEmbed ? (
              <iframe
                key={`${activeSource.url}::${adBlockEnabled || activeSource.sandboxSafe ? 'sb' : 'open'}`}
                title={`${anime.displayTitle} Episode ${episode} (${activeSource.quality})`}
                src={activeSource.url}
                className="w-full h-full border-0 bg-black"
                allowFullScreen
                allow="autoplay *; fullscreen *; picture-in-picture *; encrypted-media *"
                sandbox={
                  adBlockEnabled || activeSource.sandboxSafe
                    ? 'allow-scripts allow-same-origin allow-forms allow-presentation'
                    : undefined
                }
                referrerPolicy="strict-origin-when-cross-origin"
              />
            ) : activeSource ? (
              <>
                <video
                  ref={videoRef}
                  crossOrigin="anonymous"
                  className="w-full h-full object-contain bg-black"
                  playsInline
                  onClick={(e) => {
                    showControlsTemporarily();
                    handleVideoSurfaceClick(e);
                  }}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onSeeked={syncActiveCues}
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    const mediaDuration = v.duration || 0;
                    setDuration(mediaDuration);
                    v.volume = volume;
                    v.muted = muted;
                    v.playbackRate = playbackRate;
                    if (!restoredInitialRef.current && initialTime > 5 && (mediaDuration <= 0 || initialTime < mediaDuration - 10)) {
                      restoredInitialRef.current = true;
                      v.currentTime = initialTime;
                      setCurrentTime(initialTime);
                    }
                  }}
                  onTimeUpdate={(e) => {
                    const v = e.currentTarget;
                    setCurrentTime(v.currentTime);
                    const bucket = Math.floor(v.currentTime / 10);
                    if (bucket > 0 && bucket !== lastSavedBucketRef.current) {
                      lastSavedBucketRef.current = bucket;
                      onSaveProgress(episode, v.currentTime, v.duration || 1440);
                    }
                  }}
                  onEnded={() => {
                    if (autoNextEpisode && episode < totalEpisodes) {
                      onChangeEpisode(episode + 1);
                    }
                  }}
                >
                  {proxiedSubtitleUrl && (
                    <track
                      ref={trackElRef}
                      key={proxiedSubtitleUrl}
                      kind="subtitles"
                      src={proxiedSubtitleUrl}
                      srcLang="en"
                      label="Subtitles"
                      default
                      onLoad={syncActiveCues}
                    />
                  )}
                </video>

                {/* Shadow-Only Subtitle Overlay (moves smoothly with seek bar) */}
                {activeCues.length > 0 && (
                  <div
                    data-testid="subtitle-overlay"
                    aria-live="off"
                    className={`pointer-events-none absolute inset-x-6 sm:inset-x-12 z-10 flex flex-col items-center text-center transition-all duration-200 ${
                      controlsVisible ? 'bottom-24 sm:bottom-28' : 'bottom-8 sm:bottom-10'
                    }`}
                  >
                    {activeCues.map((line, idx) => (
                      <p
                        key={`${idx}-${line.slice(0, 16)}`}
                        className="bg-transparent text-[#fbf1c7] font-sans font-semibold text-base sm:text-xl md:text-2xl leading-snug whitespace-pre-line max-w-3xl [text-shadow:0_2px_6px_rgba(0,0,0,0.98),0_1px_2px_rgba(0,0,0,1),1px_1px_0_rgba(0,0,0,0.95),-1px_-1px_0_rgba(0,0,0,0.95),1px_-1px_0_rgba(0,0,0,0.95),-1px_1px_0_rgba(0,0,0,0.95)]"
                      >
                        {line}
                      </p>
                    ))}
                  </div>
                )}

                {/* YouTube-style +/-10s Seek Feedback Indicator */}
                {seekCue && (
                  <div
                    key={seekCue.key}
                    aria-live="polite"
                    className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-20 flex flex-col items-center justify-center gap-1 px-5 py-3 rounded-xl bg-[#1d2021]/80 border border-[#504945] text-[#fbf1c7] backdrop-blur-sm ${
                      seekCue.side === 'left' ? 'left-[14%]' : 'right-[14%]'
                    }`}
                  >
                    {seekCue.side === 'left' ? (
                      <RotateCcw className="w-6 h-6 text-[#fe8019]" aria-hidden="true" />
                    ) : (
                      <RotateCw className="w-6 h-6 text-[#fe8019]" aria-hidden="true" />
                    )}
                    <span className="text-xs font-mono font-bold tabular-nums">
                      {seekCue.side === 'left' ? `-${seekCue.seconds}s` : `+${seekCue.seconds}s`}
                    </span>
                  </div>
                )}

                {/* AniSkip Floating Skip Button */}
                {activeSkip && (
                  <button
                    type="button"
                    onClick={handleSkipInterval}
                    className={`absolute right-5 z-20 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#d65d0e] text-[#fbf1c7] hover:bg-[#fe8019] shadow-lg transition-all duration-200 cursor-pointer ${
                      controlsVisible ? 'bottom-20' : 'bottom-5'
                    }`}
                  >
                    <FastForward className="w-4 h-4" aria-hidden="true" />
                    <span>{activeSkip.skipType === 'ed' ? 'Skip Outro' : 'Skip Intro'} (S)</span>
                  </button>
                )}

                {/* Custom Gruvbox Player Control Bar */}
                <div
                  data-testid="player-controls-bar"
                  data-visible={controlsVisible ? 'true' : 'false'}
                  className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#1d2021] via-[#1d2021]/90 to-transparent px-4 pt-8 pb-3 space-y-2 transition-all duration-200 ${
                    controlsVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2 pointer-events-none'
                  }`}
                >
                  {/* Seek Bar with AniSkip Segments */}
                  <div className="relative flex items-center h-4">
                    <div className="relative w-full h-1.5 rounded-full bg-[#504945] overflow-hidden">
                      {duration > 0 &&
                        skipIntervals.map((seg) => {
                          const left = (seg.startTime / duration) * 100;
                          const width = ((seg.endTime - seg.startTime) / duration) * 100;
                          return (
                            <span
                              key={`${seg.skipType}-${seg.startTime}`}
                              aria-hidden="true"
                              style={{ left: `${left}%`, width: `${Math.max(1, width)}%` }}
                              className="absolute inset-y-0 bg-[#fabd2f]/75"
                            />
                          );
                        })}
                      <div
                        style={{ width: `${progressPct}%` }}
                        className="h-full bg-[#fe8019]"
                      />
                    </div>
                    <input
                      type="range"
                      aria-label="Seek video timeline"
                      min={0}
                      max={duration || 100}
                      step={0.5}
                      value={currentTime}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        setCurrentTime(next);
                        if (videoRef.current) videoRef.current.currentTime = next;
                      }}
                      className="absolute inset-0 w-full opacity-0 cursor-pointer"
                    />
                  </div>

                  {/* Buttons Row */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 sm:gap-3">
                      <button
                        type="button"
                        onClick={togglePlay}
                        aria-label={isPlaying ? 'Pause video' : 'Play video'}
                        className="inline-flex items-center justify-center w-9 h-9 rounded-lg hover:bg-[#3c3836] text-[#fbf1c7] cursor-pointer"
                      >
                        {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => seekBy(-10)}
                        aria-label="Rewind 10 seconds"
                        title="Back 10s (J or Left Arrow)"
                        className="inline-flex items-center gap-1 h-9 px-2 rounded-lg hover:bg-[#3c3836] text-[#ebdbb2] hover:text-[#fbf1c7] transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span className="text-[11px] font-mono font-semibold tabular-nums">10</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => seekBy(10)}
                        aria-label="Skip forward 10 seconds"
                        title="Skip 10s (L or Right Arrow)"
                        className="inline-flex items-center gap-1 h-9 px-2 rounded-lg hover:bg-[#3c3836] text-[#ebdbb2] hover:text-[#fbf1c7] transition-colors cursor-pointer"
                      >
                        <span className="text-[11px] font-mono font-semibold tabular-nums">10</span>
                        <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setMuted((prev) => {
                            if (videoRef.current) videoRef.current.muted = !prev;
                            return !prev;
                          });
                        }}
                        aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                        className="inline-flex items-center justify-center w-9 h-9 rounded-lg hover:bg-[#3c3836] text-[#ebdbb2] cursor-pointer"
                      >
                        {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                      </button>

                      <input
                        type="range"
                        aria-label="Volume"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted ? 0 : volume}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setVolume(v);
                          setMuted(v === 0);
                          if (videoRef.current) {
                            videoRef.current.volume = v;
                            videoRef.current.muted = v === 0;
                          }
                        }}
                        className="hidden sm:block w-20 accent-[#fe8019] cursor-pointer"
                      />

                      <span className="text-xs font-mono tabular-nums text-[#d5c4a1]">
                        {formatPlayerTime(currentTime)} / {formatPlayerTime(duration)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        aria-label="Playback speed"
                        value={playbackRate}
                        onChange={(e) => {
                          const rate = Number(e.target.value);
                          setPlaybackRate(rate);
                          if (videoRef.current) videoRef.current.playbackRate = rate;
                        }}
                        className="px-2 py-1 text-xs font-mono rounded bg-[#3c3836] text-[#ebdbb2] border border-[#504945] cursor-pointer"
                      >
                        {SPEED_OPTIONS.map((sp) => (
                          <option key={sp} value={sp}>
                            {sp}x
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={handlePiP}
                        aria-label="Toggle Picture in Picture"
                        className="inline-flex items-center justify-center w-9 h-9 rounded-lg hover:bg-[#3c3836] text-[#ebdbb2] cursor-pointer"
                      >
                        <PictureInPicture2 className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={toggleFullscreen}
                        aria-label={isFullscreen || isMaximized ? 'Exit fullscreen' : 'Enter fullscreen'}
                        className="inline-flex items-center justify-center w-9 h-9 rounded-lg hover:bg-[#3c3836] text-[#ebdbb2] cursor-pointer"
                      >
                        {isFullscreen || isMaximized ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              /* Loading or Retry State */
              <div className="w-full h-full flex flex-col items-center justify-center p-6 sm:p-10 text-center bg-gradient-to-br from-[#1d2021] via-[#282828] to-[#3c3836]">
                {loadingStream ? (
                  <div className="space-y-2">
                    <p className="font-display text-lg font-semibold text-[#fbf1c7]">
                      Loading Episode {episode} ({mode.toUpperCase()})...
                    </p>
                    <p className="text-xs text-[#a89984]">
                      Preparing video stream and subtitles
                    </p>
                  </div>
                ) : (
                  <div className="max-w-xl space-y-4">
                    <p className="font-display text-lg font-semibold text-[#fbf1c7]">
                      Episode {episode} Not Available in {mode.toUpperCase()}
                    </p>
                    <p className="text-sm text-[#d5c4a1] leading-relaxed">
                      {streamError}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                      {adBlockEnabled && (resolution?.sources?.length ?? 0) > 0 && (
                        <button
                          type="button"
                          onClick={handleToggleAdBlockSwitch}
                          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#d65d0e] text-[#fbf1c7] hover:bg-[#fe8019] transition-colors cursor-pointer"
                        >
                          <ShieldOff className="w-3.5 h-3.5" />
                          <span>Turn AdBlock Off (Allow Fast Mirrors)</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setReloadNonce((n) => n + 1)}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#3c3836] border border-[#665c54] text-[#fbf1c7] hover:bg-[#504945] transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Retry</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onChangeMode(mode === 'sub' ? 'dub' : 'sub')}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-[#665c54] bg-[#3c3836] text-[#fbf1c7] hover:bg-[#504945] transition-colors cursor-pointer"
                      >
                        <span>Try {mode === 'sub' ? 'DUB' : 'SUB'}</span>
                      </button>
                      {!adBlockEnabled && (
                        <button
                          type="button"
                          onClick={handleLoadMirrors}
                          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-[#665c54] bg-[#282828] text-[#fe8019] hover:bg-[#3c3836] transition-colors cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Try Web Mirrors</span>
                        </button>
                      )}
                      {anime.trailerUrl && (
                        <button
                          type="button"
                          onClick={() => setUseTrailerView(true)}
                          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-[#665c54] bg-[#282828] text-[#ebdbb2] hover:bg-[#3c3836] transition-colors cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Watch Trailer</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Stream Bar: Sub/Dub, Mirror or Quality, Subtitle Track, AniSkip Summary */}
          <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)]">
            <div className="flex flex-wrap items-center gap-3">
              <div role="group" aria-label="Audio track" className="inline-flex p-1 rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)]">
                {(['sub', 'dub'] as AudioMode[]).map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => {
                      setUseTrailerView(false);
                      onChangeMode(item);
                    }}
                    className={`px-3 py-1 text-xs font-semibold uppercase rounded-md transition-colors cursor-pointer ${
                      mode === item
                        ? 'bg-[var(--gb-bg1)] text-[var(--gb-orange)]'
                        : 'text-[var(--gb-fg3)] hover:text-[var(--gb-fg0)]'
                    }`}
                  >
                    {item}
                  </button>
                ))}
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={adBlockEnabled}
                aria-label="Toggle player AdBlock shield"
                title={
                  adBlockEnabled
                    ? 'AdBlock On: Enforces a strict popup-blocking iframe sandbox. Switch Off to use VidLink main server.'
                    : 'AdBlock Off: VidLink main server & fast mirrors enabled'
                }
                onClick={handleToggleAdBlockSwitch}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  adBlockEnabled
                    ? 'border-[var(--gb-green)] bg-[var(--gb-green)]/15 text-[var(--gb-green)]'
                    : 'border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg3)] hover:text-[var(--gb-fg0)]'
                }`}
              >
                {adBlockEnabled ? (
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ShieldOff className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{adBlockEnabled ? 'AdBlock On' : 'AdBlock Off'}</span>
              </button>

              {activeSource?.isEmbed && visibleSources.length > 0 ? (
                <div role="group" aria-label="Stream server mirror" className="inline-flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-[var(--gb-fg3)] mr-1">Server</span>
                  {visibleSources.map((src) => {
                    const selected = activeSource.server === src.server;
                    return (
                      <button
                        key={src.server}
                        type="button"
                        onClick={() => {
                          setUseTrailerView(false);
                          setActiveSource(src);
                        }}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                          selected
                            ? 'border-[var(--gb-orange)] bg-[var(--gb-orange-bright)] text-[#fbf1c7]'
                            : 'border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg2)] hover:text-[var(--gb-fg0)]'
                        }`}
                      >
                        {src.quality}
                      </button>
                    );
                  })}
                  <span className="text-[11px] text-[var(--gb-fg4)] ml-1">
                    {adBlockEnabled
                      ? mode === 'dub'
                        ? 'Sandbox locked · Turn AdBlock Off for VidNest Dub'
                        : 'Sandbox locked · External sites & popups blocked'
                      : visibleSources.length > 1
                        ? activeSource.server === 'vidnest' && mode === 'dub'
                          ? 'VidNest Dub active · Switch server if mirror fails'
                          : 'VidLink main server · Switch server if mirror fails'
                        : ''}
                  </span>
                </div>
              ) : !resolution?.sources?.some((s) => s.isEmbed) ? (
                <label className="inline-flex items-center gap-2 text-xs text-[var(--gb-fg3)]">
                  <span>Quality</span>
                  <select
                    aria-label="Stream quality"
                    value={activeSource?.quality || quality}
                    onChange={(e) => handleSelectQuality(e.target.value as QualityPref)}
                    className="px-2.5 py-1.5 rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg0)] text-xs font-mono cursor-pointer"
                  >
                    {availableQualities.map((q) => (
                      <option key={q} value={q}>
                        {q}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span className="text-xs text-[var(--gb-fg4)]">
                  External sites blocked · Turn AdBlock Off to allow unsandboxed mirrors
                </span>
              )}

              {!activeSource?.isEmbed && availableSubtitles.length > 0 && (
                <label className="inline-flex items-center gap-2 text-xs text-[var(--gb-fg3)]">
                  <Subtitles className="w-3.5 h-3.5 text-[var(--gb-aqua)]" aria-hidden="true" />
                  <select
                    aria-label="Subtitle language"
                    value={selectedSubUrl}
                    onChange={(e) => setSelectedSubUrl(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg0)] text-xs cursor-pointer max-w-[140px]"
                  >
                    <option value="">Subtitles Off</option>
                    {availableSubtitles.map((sub) => (
                      <option key={sub.url} value={sub.url}>
                        {sub.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {!activeSource?.isEmbed && skipIntervals.length > 0 && (
                <span className="text-xs font-mono text-[var(--gb-yellow)] tabular-nums">
                  Skip markers:{' '}
                  {skipIntervals
                    .map(
                      (s) =>
                        `${s.skipType.toUpperCase()} ${formatPlayerTime(s.startTime)}-${formatPlayerTime(s.endTime)}`
                    )
                    .join(' · ')}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canDownload && (
                <button
                  type="button"
                  onClick={handleDownloadEpisode}
                  disabled={downloadState === 'preparing'}
                  aria-label={`Download Episode ${episode}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg1)] hover:border-[var(--gb-green)] hover:text-[var(--gb-green)] disabled:opacity-60 disabled:cursor-wait transition-colors cursor-pointer"
                >
                  {downloadState === 'preparing' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--gb-green)]" aria-hidden="true" />
                  ) : (
                    <Download className="w-3.5 h-3.5 text-[var(--gb-green)]" aria-hidden="true" />
                  )}
                  <span>
                    {downloadState === 'preparing'
                      ? 'Preparing...'
                      : downloadState === 'started'
                        ? 'Downloading...'
                        : 'Download'}
                  </span>
                </button>
              )}

              {anime.trailerUrl && (
                <button
                  type="button"
                  onClick={() => setUseTrailerView((prev) => !prev)}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg2)] hover:text-[var(--gb-fg0)] cursor-pointer"
                >
                  {useTrailerView ? 'Back to Episode' : 'Trailer'}
                </button>
              )}

              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen || isMaximized ? 'Exit fullscreen' : 'Maximize player window'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg1)] hover:border-[var(--gb-orange)] hover:text-[var(--gb-orange)] transition-colors cursor-pointer"
              >
                {isFullscreen || isMaximized ? (
                  <Minimize className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Maximize className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{isFullscreen || isMaximized ? 'Restore' : 'Fullscreen'}</span>
              </button>
            </div>
          </div>
          {downloadError && (
            <p role="alert" className="text-xs text-[var(--gb-red)] px-1">
              Download error: {downloadError}
            </p>
          )}
        </div>

        {/* Right Episode Rail + Quiet Side Partner Card */}
        <div className="lg:col-span-3 space-y-4">
          <aside className="rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)] p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-semibold text-[var(--gb-fg0)]">
                Episodes
              </h2>
              <span className="text-xs font-mono text-[var(--gb-fg4)] tabular-nums">
                {episode}/{totalEpisodes}
              </span>
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-3 gap-2 max-h-[420px] overflow-y-auto pr-1">
              {Array.from({ length: Math.min(totalEpisodes, 300) }, (_, i) => i + 1).map((ep) => {
                const active = ep === episode;
                return (
                  <button
                    key={ep}
                    type="button"
                    onClick={() => onChangeEpisode(ep)}
                    aria-current={active ? 'true' : undefined}
                    className={`h-9 rounded-lg border font-mono text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--gb-orange)] bg-[var(--gb-orange-bright)] text-[#fbf1c7]'
                        : 'border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg1)] hover:border-[var(--gb-orange)]'
                    }`}
                  >
                    {ep}
                  </button>
                );
              })}
            </div>
          </aside>

          <AdSlot placement="player-side" variant="compact" disabled={adBlockEnabled} />
        </div>
      </div>
    </section>
  );
}
