import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FastForward,
  Link2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AnimeItem,
  AudioMode,
  PlayerBackend,
  QualityPref,
  SkipInterval,
  StreamResolution,
  StreamSource,
} from '../types/anime';
import {
  fetchAniSkip,
  isTauriDesktop,
  launchDesktopPlayer,
  resolveStream,
} from '../services/api';
import {
  buildMpvCommand,
  formatPlayerTime,
  getActiveSkipInterval,
} from '../utils/aniCore';

interface GruvboxPlayerProps {
  anime: AnimeItem;
  episode: number;
  totalEpisodes: number;
  mode: AudioMode;
  quality: QualityPref;
  autoSkipIntro: boolean;
  autoNextEpisode: boolean;
  playerBackend: PlayerBackend;
  mpvFlags: string;
  onChangeEpisode: (ep: number) => void;
  onChangeMode: (mode: AudioMode) => void;
  onChangeQuality: (quality: QualityPref) => void;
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
  autoSkipIntro,
  autoNextEpisode,
  playerBackend,
  mpvFlags,
  onChangeEpisode,
  onChangeMode,
  onChangeQuality,
  onSaveProgress,
  onBack,
}: GruvboxPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [resolution, setResolution] = useState<StreamResolution | null>(null);
  const [activeSource, setActiveSource] = useState<StreamSource | null>(null);
  const [customStreamUrl, setCustomStreamUrl] = useState('');
  const [showCustomUrlInput, setShowCustomUrlInput] = useState(false);
  const [useTrailerView, setUseTrailerView] = useState(false);
  const [loadingStream, setLoadingStream] = useState(true);
  const [streamError, setStreamError] = useState<string | null>(null);

  const [skipIntervals, setSkipIntervals] = useState<SkipInterval[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [desktopFeedback, setDesktopFeedback] = useState<string | null>(null);

  const activeSkip = useMemo(
    () => getActiveSkipInterval(skipIntervals, currentTime),
    [skipIntervals, currentTime]
  );

  // Load AniSkip OP/ED intervals and stream resolution whenever anime/episode/mode changes
  useEffect(() => {
    let cancelled = false;
    setLoadingStream(true);
    setStreamError(null);
    setUseTrailerView(false);
    setDesktopFeedback(null);

    Promise.all([
      resolveStream({
        title: anime.displayTitle,
        episode,
        mode,
        quality,
        miruroId: anime.miruroId,
      }),
      fetchAniSkip(anime.malId, episode),
    ])
      .then(([streamRes, skips]) => {
        if (cancelled) return;
        setResolution(streamRes);
        setSkipIntervals(skips);
        if (streamRes.ok && streamRes.selected) {
          setActiveSource(streamRes.selected);
          setStreamError(null);
        } else {
          setActiveSource(null);
          setStreamError(streamRes.message || 'Stream unavailable in this environment.');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setStreamError((err as Error).message || 'Failed to resolve episode stream.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingStream(false);
      });

    return () => {
      cancelled = true;
    };
  }, [anime.id, anime.displayTitle, anime.malId, anime.miruroId, episode, mode, quality]);

  // Wire Hls.js or native video playback when activeSource changes
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeSource) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const playbackUrl =
      !isTauriDesktop() && activeSource.isHls && activeSource.referer
        ? `/api/hls-proxy?${new URLSearchParams({
            url: activeSource.url,
            referer: activeSource.referer,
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
          setStreamError(`HLS playback error (${data.details}). Try another quality or external mpv.`);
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
  }, [activeSource]);

  // Save initial/periodic watch history entry
  useEffect(() => {
    onSaveProgress(episode, currentTime, duration || 1440);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anime.id, episode]);

  // Auto-skip OP/ED if enabled
  useEffect(() => {
    if (autoSkipIntro && activeSkip && videoRef.current) {
      videoRef.current.currentTime = activeSkip.endTime;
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
    video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + delta));
  }, []);

  const handleSkipInterval = useCallback(() => {
    if (!activeSkip || !videoRef.current) return;
    videoRef.current.currentTime = activeSkip.endTime;
  }, [activeSkip]);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Keyboard shortcuts matching standard media players
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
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
  }, [activeSkip, handleSkipInterval, seekBy, toggleFullscreen, togglePlay]);

  const cliCommand = useMemo(
    () =>
      buildMpvCommand({
        title: anime.displayTitle,
        episode,
        source: activeSource,
        player: playerBackend === 'builtin' ? 'mpv' : playerBackend,
        mode,
        quality,
        extraFlags: mpvFlags,
      }),
    [activeSource, anime.displayTitle, episode, mode, mpvFlags, playerBackend, quality]
  );

  const handleLoadCustomUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customStreamUrl.trim();
    if (!trimmed) return;
    setUseTrailerView(false);
    setStreamError(null);
    setActiveSource({
      quality: 'custom',
      server: 'custom',
      url: trimmed,
      referer: '',
      origin: '',
      isHls: trimmed.includes('.m3u8'),
    });
  };

  const handleLaunchExternal = async (kind: PlayerBackend) => {
    if (isTauriDesktop() && activeSource) {
      try {
        const msg = await launchDesktopPlayer({
          playerKind: kind,
          title: anime.displayTitle,
          episode,
          streamUrl: activeSource.url,
          referer: activeSource.referer,
          origin: activeSource.origin,
          subtitleUrl: activeSource.subtitleUrl,
          audioUrl: activeSource.audioUrl,
          extraFlags: mpvFlags,
        });
        setDesktopFeedback(msg);
      } catch (err) {
        setDesktopFeedback((err as Error).message);
      }
      return;
    }

    const cmd = buildMpvCommand({
      title: anime.displayTitle,
      episode,
      source: activeSource,
      player: kind === 'builtin' ? 'mpv' : kind,
      mode,
      quality,
      extraFlags: mpvFlags,
    });
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(true);
      setDesktopFeedback(`Copied ${kind.toUpperCase()} command to clipboard.`);
      setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      setDesktopFeedback(cmd);
    }
  };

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

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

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
              Episode {episode} of {totalEpisodes} · {mode.toUpperCase()} · {quality}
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
            className="relative w-full aspect-video rounded-xl overflow-hidden border border-[var(--gb-border)] bg-[#1d2021] text-[#ebdbb2]"
          >
            {useTrailerView && anime.trailerUrl ? (
              <iframe
                title={`${anime.displayTitle} official trailer`}
                src={anime.trailerUrl}
                className="w-full h-full border-0"
                allow="autoplay; encrypted-media; fullscreen"
                allowFullScreen
              />
            ) : activeSource ? (
              <>
                <video
                  ref={videoRef}
                  className="w-full h-full object-contain bg-black"
                  playsInline
                  onClick={togglePlay}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    setDuration(v.duration || 0);
                    v.volume = volume;
                    v.muted = muted;
                    v.playbackRate = playbackRate;
                  }}
                  onTimeUpdate={(e) => {
                    const v = e.currentTarget;
                    setCurrentTime(v.currentTime);
                    if (Math.floor(v.currentTime) % 10 === 0) {
                      onSaveProgress(episode, v.currentTime, v.duration || 1440);
                    }
                  }}
                  onEnded={() => {
                    if (autoNextEpisode && episode < totalEpisodes) {
                      onChangeEpisode(episode + 1);
                    }
                  }}
                >
                  {activeSource.subtitleUrl && (
                    <track kind="subtitles" src={activeSource.subtitleUrl} srcLang="en" label="English" default />
                  )}
                </video>

                {/* AniSkip Floating Skip Button */}
                {activeSkip && (
                  <button
                    type="button"
                    onClick={handleSkipInterval}
                    className="absolute right-5 bottom-20 z-20 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#d65d0e] text-[#fbf1c7] hover:bg-[#fe8019] shadow-lg transition-colors cursor-pointer"
                  >
                    <FastForward className="w-4 h-4" aria-hidden="true" />
                    <span>{activeSkip.skipType === 'ed' ? 'Skip Outro' : 'Skip Intro'} (S)</span>
                  </button>
                )}

                {/* Custom Gruvbox Player Control Bar */}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#1d2021] via-[#1d2021]/90 to-transparent px-4 pt-8 pb-3 space-y-2">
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
                              className="absolute inset-y-0 bg-[#fabd2f]/70"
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
                        aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                        className="inline-flex items-center justify-center w-9 h-9 rounded-lg hover:bg-[#3c3836] text-[#ebdbb2] cursor-pointer"
                      >
                        {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              /* Stream Loading or Upstream Cloudflare Info State */
              <div className="w-full h-full flex flex-col items-center justify-center p-6 sm:p-10 text-center bg-gradient-to-br from-[#1d2021] via-[#282828] to-[#3c3836]">
                {loadingStream ? (
                  <div className="space-y-2">
                    <p className="font-display text-lg font-semibold text-[#fbf1c7]">
                      Resolving Episode {episode} ({mode.toUpperCase()})...
                    </p>
                    <p className="text-xs text-[#a89984]">
                      Querying stream sources and AniSkip intro timestamps
                    </p>
                  </div>
                ) : (
                  <div className="max-w-2xl space-y-4">
                    <p className="font-display text-lg font-semibold text-[#fbf1c7]">
                      {resolution?.cloudflareBlocked
                        ? 'Direct Stream Requires Desktop / Residential IP'
                        : 'Stream Ready for External Launch or Custom URL'}
                    </p>
                    <p className="text-sm text-[#d5c4a1] leading-relaxed">
                      {streamError}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                      {anime.trailerUrl && (
                        <button
                          type="button"
                          onClick={() => setUseTrailerView(true)}
                          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#d65d0e] text-[#fbf1c7] hover:bg-[#fe8019] transition-colors cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Watch Official Trailer</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowCustomUrlInput((v) => !v)}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-[#665c54] bg-[#3c3836] text-[#fbf1c7] hover:bg-[#504945] transition-colors cursor-pointer"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>Load HLS / MP4 URL</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLaunchExternal('mpv')}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-[#665c54] bg-[#282828] text-[#8ec07c] hover:bg-[#3c3836] transition-colors cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{isTauriDesktop() ? 'Launch in mpv' : 'Copy ani-cli Command'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Custom Stream URL Form (Disclosure) */}
          {showCustomUrlInput && (
            <form
              onSubmit={handleLoadCustomUrl}
              className="flex flex-col sm:flex-row gap-3 p-4 rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)]"
            >
              <label className="sr-only" htmlFor="custom-stream-input">
                Stream URL
              </label>
              <input
                id="custom-stream-input"
                type="url"
                value={customStreamUrl}
                onChange={(e) => setCustomStreamUrl(e.target.value)}
                placeholder="https://example.com/episode.m3u8 or .mp4"
                required
                className="flex-1 px-3.5 py-2 text-sm font-mono rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg0)] placeholder:text-[var(--gb-fg4)] focus-visible:outline-2 focus-visible:outline-[var(--gb-orange)]"
              />
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--gb-orange-bright)] text-[#fbf1c7] hover:bg-[var(--gb-orange)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Play Stream
              </button>
            </form>
          )}

          {/* Stream Bar: Sub/Dub, Quality, AniSkip Summary, External Players */}
          <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)]">
            <div className="flex flex-wrap items-center gap-3">
              <div role="group" aria-label="Audio track" className="inline-flex p-1 rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)]">
                {(['sub', 'dub'] as AudioMode[]).map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => onChangeMode(item)}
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

              <label className="inline-flex items-center gap-2 text-xs text-[var(--gb-fg3)]">
                <span>Quality</span>
                <select
                  value={quality}
                  onChange={(e) => onChangeQuality(e.target.value as QualityPref)}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg0)] text-xs font-mono cursor-pointer"
                >
                  <option value="best">best</option>
                  <option value="1080p">1080p</option>
                  <option value="720p">720p</option>
                  <option value="480p">480p</option>
                </select>
              </label>

              {skipIntervals.length > 0 && (
                <span className="text-xs font-mono text-[var(--gb-yellow)] tabular-nums">
                  AniSkip:{' '}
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
              <button
                type="button"
                onClick={() => setShowCustomUrlInput((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg1)] hover:bg-[var(--gb-bg2)] transition-colors cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Custom URL</span>
              </button>
              <button
                type="button"
                onClick={() => handleLaunchExternal('mpv')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg1)] hover:bg-[var(--gb-bg2)] transition-colors cursor-pointer"
              >
                {copiedCmd ? <Check className="w-3.5 h-3.5 text-[var(--gb-green)]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{isTauriDesktop() ? 'Open mpv' : 'mpv CLI'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleLaunchExternal('vlc')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg1)] hover:bg-[var(--gb-bg2)] transition-colors cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{isTauriDesktop() ? 'Open VLC' : 'VLC CLI'}</span>
              </button>
            </div>
          </div>

          {desktopFeedback && (
            <p className="text-xs font-mono text-[var(--gb-aqua)] px-1">{desktopFeedback}</p>
          )}
          <p className="text-xs font-mono text-[var(--gb-fg4)] truncate px-1" title={cliCommand}>
            {cliCommand}
          </p>
        </div>

        {/* Right Episode Rail */}
        <aside className="lg:col-span-3 rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)] p-4">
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
      </div>
    </section>
  );
}
