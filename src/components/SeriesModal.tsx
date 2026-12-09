import { useEffect, useRef, useState } from 'react';
import { Layers, Play, X } from 'lucide-react';
import type { AnimeItem, AnimeSeasonItem, AudioMode, QualityPref } from '../types/anime';
import { fetchAnimeDetail, fetchAnimeSeasonChain } from '../services/api';
import { formatCountdownSeconds, formatRelationBadge } from '../utils/aniCore';
import { AnimeCover } from './AnimeCover';

interface SeriesModalProps {
  anime: AnimeItem;
  mode: AudioMode;
  quality: QualityPref;
  lastWatchedEpisode?: number;
  historyMap?: Map<number, number>;
  onChangeMode: (mode: AudioMode) => void;
  onChangeQuality: (quality: QualityPref) => void;
  onPlayEpisode: (anime: AnimeItem, episode: number) => void;
  onClose: () => void;
}

const QUALITIES: QualityPref[] = ['best', '1080p', '720p', '480p'];

function computeFallbackEpisodes(item: AnimeItem): number[] {
  if (item.status === 'NOT_YET_RELEASED' && !item.episodes) {
    return [];
  }
  const count = item.nextAiringEpisode
    ? Math.max(1, item.nextAiringEpisode.episode - 1)
    : item.episodes || 12;
  return Array.from({ length: Math.min(count, 200) }, (_, i) => i + 1);
}

export function SeriesModal({
  anime,
  mode,
  quality,
  lastWatchedEpisode,
  historyMap,
  onChangeMode,
  onChangeQuality,
  onPlayEpisode,
  onClose,
}: SeriesModalProps) {
  const modalBodyRef = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState<number>(anime.id);
  const [detail, setDetail] = useState<AnimeItem>(anime);
  const [episodes, setEpisodes] = useState<number[]>(() => computeFallbackEpisodes(anime));
  const [seasons, setSeasons] = useState<AnimeSeasonItem[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(true);
  const [loadingSeasons, setLoadingSeasons] = useState(true);

  useEffect(() => {
    setActiveId(anime.id);
    setDetail(anime);
    setEpisodes(computeFallbackEpisodes(anime));
    setSeasons([]);
  }, [anime]);

  const activeLastWatched =
    detail.id === anime.id ? lastWatchedEpisode : historyMap?.get(detail.id);
  const selectedDefaultEp = activeLastWatched ?? episodes[0] ?? 1;
  const isUnreleased = detail.status === 'NOT_YET_RELEASED' && episodes.length === 0;

  useEffect(() => {
    let cancelled = false;
    setLoadingEpisodes(true);
    setLoadingSeasons(true);

    fetchAnimeDetail(activeId)
      .then((res) => {
        if (cancelled) return;
        setDetail(res.anime);
        if (res.anime.status === 'NOT_YET_RELEASED' && !res.anime.episodes) {
          setEpisodes([]);
        } else if (res.episodeNumbers.length > 0) {
          setEpisodes(res.episodeNumbers);
        }
        setSeasons(res.seasons);
        setLoadingEpisodes(false);

        return fetchAnimeSeasonChain(res.anime.id, res.seasons).then((fullChain) => {
          if (!cancelled && fullChain.length > 0) {
            setSeasons(fullChain);
          }
        });
      })
      .catch(() => {
        // retain initial summary
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingEpisodes(false);
          setLoadingSeasons(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSelectSeason = (seasonItem: AnimeSeasonItem) => {
    if (seasonItem.id === detail.id) return;
    setActiveId(seasonItem.id);
    setDetail(seasonItem);
    setEpisodes(computeFallbackEpisodes(seasonItem));
    modalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="series-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/70 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={modalBodyRef}
        className="relative w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg1)] shadow-2xl"
      >
        {/* Banner Header */}
        <div className="relative h-44 sm:h-52 w-full overflow-hidden bg-[var(--gb-bg0-h)] border-b border-[var(--gb-border)]">
          {detail.bannerImage ? (
            <img
              src={detail.bannerImage}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-55"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-r from-[var(--gb-bg0-h)] via-[var(--gb-bg1)] to-[var(--gb-bg0-h)]" />
          )}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-[var(--gb-bg0)] via-[var(--gb-bg0)]/45 to-transparent"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close series details"
            className="absolute top-4 right-4 inline-flex items-center justify-center w-10 h-10 rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)]/90 text-[var(--gb-fg0)] hover:bg-[var(--gb-bg2)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--gb-orange)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 sm:p-8 -mt-20 relative">
          <div className="flex flex-col sm:flex-row gap-6 items-start">
            <div className="w-32 sm:w-40 shrink-0 rounded-lg overflow-hidden border border-[var(--gb-border)] bg-[var(--gb-bg1)] aspect-[3/4]">
              <AnimeCover src={detail.coverImage} alt={detail.displayTitle} className="w-full h-full" />
            </div>

            <div className="flex-1 min-w-0 pt-2 sm:pt-10">
              <h2 id="series-modal-title" className="font-display text-2xl sm:text-3xl font-bold text-[var(--gb-fg0)] leading-tight">
                {detail.displayTitle}
              </h2>
              {detail.title.romaji && detail.title.romaji !== detail.displayTitle && (
                <p className="text-sm text-[var(--gb-fg4)] mt-1">{detail.title.romaji}</p>
              )}

              <p className="mt-3 text-xs sm:text-sm text-[var(--gb-fg3)] tabular-nums">
                {[
                  detail.seasonYear ? String(detail.seasonYear) : null,
                  detail.format,
                  detail.episodes ? `${detail.episodes} Episodes` : null,
                  detail.duration ? `${detail.duration} min` : null,
                  detail.averageScore ? `Score ${(detail.averageScore / 10).toFixed(1)}` : null,
                  detail.nextAiringEpisode
                    ? `Ep ${detail.nextAiringEpisode.episode} in ${formatCountdownSeconds(detail.nextAiringEpisode.timeUntilAiring)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>

              {detail.genres.length > 0 && (
                <p className="mt-1.5 text-xs text-[var(--gb-aqua)]">
                  {detail.genres.join(' · ')}
                </p>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-3">
                {isUnreleased ? (
                  <span className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)] text-[var(--gb-fg3)]">
                    Not Yet Aired
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onPlayEpisode(detail, selectedDefaultEp)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-[var(--gb-orange-bright)] text-[#fbf1c7] hover:bg-[var(--gb-orange)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gb-orange)]"
                  >
                    <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                    <span>
                      {activeLastWatched
                        ? `Continue Episode ${activeLastWatched}`
                        : `Watch Episode ${selectedDefaultEp}`}
                    </span>
                  </button>
                )}

                {/* Sub / Dub Segmented Control */}
                <div role="group" aria-label="Audio track" className="inline-flex p-1 rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)]">
                  {(['sub', 'dub'] as AudioMode[]).map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => onChangeMode(item)}
                      className={`px-3 py-1.5 text-xs font-semibold uppercase rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        mode === item
                          ? 'bg-[var(--gb-bg0)] text-[var(--gb-orange)]'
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
                    className="px-2.5 py-2 rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)] text-[var(--gb-fg0)] text-xs font-mono cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--gb-orange)]"
                  >
                    {QUALITIES.map((q) => (
                      <option key={q} value={q}>
                        {q}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </div>

          {/* Synopsis */}
          <p className="mt-6 text-sm leading-relaxed text-[var(--gb-fg2)] max-w-3xl whitespace-pre-line">
            {detail.description}
          </p>

          {/* Other Seasons & Related Entries */}
          {(seasons.length > 1 || loadingSeasons) && (
            <div className="mt-7">
              <div className="flex items-center justify-between mb-3">
                <h3 className="inline-flex items-center gap-2 font-display text-base font-semibold text-[var(--gb-fg0)]">
                  <Layers className="w-4 h-4 text-[var(--gb-orange)]" aria-hidden="true" />
                  <span>
                    Seasons &amp; Related{seasons.length > 1 ? ` (${seasons.length})` : ''}
                  </span>
                </h3>
                {loadingSeasons && (
                  <span className="text-xs text-[var(--gb-fg4)]">Checking related seasons...</span>
                )}
              </div>

              {seasons.length > 1 && (
                <div
                  role="list"
                  aria-label="Related seasons and sequels"
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5"
                >
                  {seasons.map((seasonItem) => {
                    const isCurrent = seasonItem.id === detail.id;
                    const relLabel = formatRelationBadge(
                      seasonItem.relationType,
                      seasonItem.format,
                      isCurrent
                    );
                    const metaLine = [
                      seasonItem.seasonYear ? String(seasonItem.seasonYear) : null,
                      seasonItem.format,
                      seasonItem.episodes
                        ? `${seasonItem.episodes} eps`
                        : seasonItem.status === 'NOT_YET_RELEASED'
                          ? 'Upcoming'
                          : null,
                    ]
                      .filter(Boolean)
                      .join(' · ');

                    return (
                      <button
                        key={seasonItem.id}
                        type="button"
                        onClick={() => handleSelectSeason(seasonItem)}
                        aria-current={isCurrent ? 'true' : undefined}
                        className={`flex items-center gap-3 p-2.5 rounded-lg border text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--gb-orange)] ${
                          isCurrent
                            ? 'border-[var(--gb-orange)] bg-[var(--gb-orange-bright)]/15'
                            : 'border-[var(--gb-border)] bg-[var(--gb-bg1)] hover:border-[var(--gb-orange)] hover:bg-[var(--gb-bg2)]'
                        }`}
                      >
                        <div className="w-12 h-16 shrink-0 rounded overflow-hidden border border-[var(--gb-border)] bg-[var(--gb-bg0)]">
                          <AnimeCover
                            src={seasonItem.coverImage}
                            alt={seasonItem.displayTitle}
                            className="w-full h-full"
                          />
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <span
                            className={`block text-[10px] font-mono font-semibold uppercase tracking-wide ${
                              isCurrent ? 'text-[var(--gb-orange)]' : 'text-[var(--gb-aqua)]'
                            }`}
                          >
                            {relLabel}
                          </span>
                          <p className="text-xs font-semibold text-[var(--gb-fg0)] line-clamp-2 leading-snug">
                            {seasonItem.displayTitle}
                          </p>
                          {metaLine && (
                            <p className="text-[11px] text-[var(--gb-fg4)] tabular-nums truncate">
                              {metaLine}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Episodes Grid */}
          <div className="mt-7">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-base font-semibold text-[var(--gb-fg0)]">
                Episodes ({episodes.length})
              </h3>
              {loadingEpisodes && (
                <span className="text-xs text-[var(--gb-fg4)]">Updating episode list...</span>
              )}
            </div>

            {isUnreleased ? (
              <p className="text-xs text-[var(--gb-fg3)] rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)] p-4">
                This season has not aired yet. Select another season above to watch available episodes.
              </p>
            ) : (
              <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2 max-h-60 overflow-y-auto pr-1">
                {episodes.map((ep) => {
                  const isLast = ep === activeLastWatched;
                  return (
                    <button
                      key={ep}
                      type="button"
                      onClick={() => onPlayEpisode(detail, ep)}
                      aria-label={`Play Episode ${ep}`}
                      className={`h-10 rounded-lg border font-mono text-xs font-semibold tabular-nums transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--gb-orange)] ${
                        isLast
                          ? 'border-[var(--gb-orange)] bg-[var(--gb-orange-bright)]/20 text-[var(--gb-orange)]'
                          : 'border-[var(--gb-border)] bg-[var(--gb-bg1)] text-[var(--gb-fg1)] hover:border-[var(--gb-orange)] hover:text-[var(--gb-orange)]'
                      }`}
                    >
                      {ep}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

