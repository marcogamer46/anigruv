import { Play, Trash2 } from 'lucide-react';
import type { HistoryEntry } from '../types/anime';
import { formatPlayerTime } from '../utils/aniCore';
import { AnimeCover } from './AnimeCover';

interface HistoryViewProps {
  entries: HistoryEntry[];
  onResume: (entry: HistoryEntry) => void;
  onDelete: (anilistId?: number) => void;
  onBrowseCatalog: () => void;
}

export function HistoryView({ entries, onResume, onDelete, onBrowseCatalog }: HistoryViewProps) {
  return (
    <section aria-label="Watch history" className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--gb-border)] pb-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--gb-fg0)]">Continue Watching</h1>
          <p className="text-sm text-[var(--gb-fg4)] mt-1">
            Synced watch history matching ani-cli episode state
          </p>
        </div>

        {entries.length > 0 && (
          <button
            type="button"
            onClick={() => onDelete()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)] text-[var(--gb-red)] hover:bg-[var(--gb-bg2)] transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Clear History</span>
          </button>
        )}
      </div>

      {entries.length === 0 ? (
        <div className="rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)] p-10 text-center space-y-4">
          <h2 className="font-display text-lg font-semibold text-[var(--gb-fg0)]">No watch history yet</h2>
          <p className="text-sm text-[var(--gb-fg3)] max-w-md mx-auto">
            Open any anime from Discover and start an episode to track your progress here.
          </p>
          <button
            type="button"
            onClick={onBrowseCatalog}
            className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-[var(--gb-orange-bright)] text-[#fbf1c7] hover:bg-[var(--gb-orange)] transition-colors cursor-pointer"
          >
            Browse Anime
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {entries.map((entry) => {
            const pct =
              entry.durationSeconds > 0
                ? Math.min(100, Math.round((entry.progressSeconds / entry.durationSeconds) * 100))
                : 0;
            return (
              <article
                key={entry.anilistId}
                className="flex gap-4 p-4 rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)]"
              >
                <div className="w-20 shrink-0 rounded-lg overflow-hidden aspect-[3/4] border border-[var(--gb-border)]">
                  <AnimeCover src={entry.coverImage} alt={entry.title} className="w-full h-full" />
                </div>

                <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-semibold text-[var(--gb-fg0)] line-clamp-1">
                      {entry.title}
                    </h3>
                    <p className="text-xs text-[var(--gb-fg3)] tabular-nums mt-0.5">
                      Episode {entry.episode}
                      {entry.totalEpisodes ? ` of ${entry.totalEpisodes}` : ''} · {entry.mode.toUpperCase()} ·{' '}
                      {formatPlayerTime(entry.progressSeconds)}
                    </p>
                  </div>

                  <div className="w-full h-1.5 rounded-full bg-[var(--gb-bg2)] overflow-hidden">
                    <div
                      style={{ width: `${Math.max(4, pct)}%` }}
                      className="h-full bg-[var(--gb-orange)]"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onResume(entry)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--gb-orange-bright)] text-[#fbf1c7] hover:bg-[var(--gb-orange)] transition-colors cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                      <span>Resume Ep {entry.episode}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onDelete(entry.anilistId)}
                      aria-label={`Remove ${entry.title} from history`}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--gb-border)] text-[var(--gb-fg4)] hover:text-[var(--gb-red)] hover:bg-[var(--gb-bg2)] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
