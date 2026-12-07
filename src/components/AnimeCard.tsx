import { Play } from 'lucide-react';
import type { AnimeItem } from '../types/anime';
import { formatCountdownSeconds } from '../utils/aniCore';
import { AnimeCover } from './AnimeCover';

interface AnimeCardProps {
  anime: AnimeItem;
  onOpen: (anime: AnimeItem) => void;
}

export function AnimeCard({ anime, onOpen }: AnimeCardProps) {
  const scoreDisplay = anime.averageScore ? `${(anime.averageScore / 10).toFixed(1)}` : null;
  const epsDisplay = anime.nextAiringEpisode
    ? `Ep ${anime.nextAiringEpisode.episode} in ${formatCountdownSeconds(anime.nextAiringEpisode.timeUntilAiring)}`
    : anime.episodes
      ? `${anime.episodes} eps`
      : anime.format || 'Series';

  return (
    <article className="group flex flex-col rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)] overflow-hidden transition-transform duration-200 hover:-translate-y-0.5">
      <button
        type="button"
        onClick={() => onOpen(anime)}
        aria-label={`Open ${anime.displayTitle}`}
        className="text-left flex flex-col flex-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--gb-orange)]"
      >
        <div className="relative w-full aspect-[3/4] overflow-hidden bg-[var(--gb-bg0-h)]">
          <AnimeCover
            src={anime.coverImage}
            alt={anime.displayTitle}
            className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
          />
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[var(--gb-scrim)] to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-end justify-end p-3"
          >
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[var(--gb-orange-bright)] text-[#fbf1c7]">
              <Play className="w-4 h-4 fill-current" />
            </span>
          </div>
        </div>

        <div className="p-3.5 flex flex-col gap-1.5 flex-1">
          <h3 className="font-display text-sm font-semibold text-[var(--gb-fg0)] line-clamp-2 leading-snug group-hover:text-[var(--gb-orange)] transition-colors">
            {anime.displayTitle}
          </h3>
          <p className="mt-auto text-xs text-[var(--gb-fg4)] tabular-nums truncate">
            {anime.seasonYear ? `${anime.seasonYear} · ` : ''}
            {epsDisplay}
            {scoreDisplay ? ` · ${scoreDisplay}` : ''}
          </p>
        </div>
      </button>
    </article>
  );
}
