import { useEffect, useState } from 'react';
import { Calendar, Search } from 'lucide-react';
import type { AnimeItem, ScheduleItem } from '../types/anime';
import { fetchCatalog, fetchSchedule } from '../services/api';
import { formatCountdownSeconds } from '../utils/aniCore';
import { AnimeCover } from './AnimeCover';

interface ScheduleViewProps {
  onOpenAnime: (anime: AnimeItem) => void;
}

export function ScheduleView({ onOpenAnime }: ScheduleViewProps) {
  const [airingAnime, setAiringAnime] = useState<AnimeItem[]>([]);
  const [scheduleRows, setScheduleRows] = useState<ScheduleItem[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [hasSearched, setHasSearched] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([fetchCatalog('airing', 1), fetchSchedule('')])
      .then(([airing, rows]) => {
        if (!cancelled) {
          setAiringAnime(airing.items.filter((a) => a.nextAiringEpisode));
          setScheduleRows(rows);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleScheduleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setHasSearched(true);
    try {
      const rows = await fetchSchedule(query);
      setScheduleRows(rows);
    } finally {
      setLoading(false);
    }
  };

  return (
    <section aria-label="Airing schedule and countdowns" className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[var(--gb-border)] pb-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--gb-fg0)]">Airing Schedule</h1>
          <p className="text-sm text-[var(--gb-fg4)] mt-1">
            Live next-episode countdowns from AniList and AnimeSchedule
          </p>
        </div>

        <form onSubmit={handleScheduleSearch} className="flex items-center gap-2 w-full sm:w-80">
          <label htmlFor="schedule-search" className="sr-only">
            Filter airing schedule
          </label>
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--gb-fg4)] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              id="schedule-search"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Check countdown for title..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)] text-[var(--gb-fg0)] placeholder:text-[var(--gb-fg4)] focus-visible:outline-2 focus-visible:outline-[var(--gb-orange)]"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--gb-orange-bright)] text-[#fbf1c7] hover:bg-[var(--gb-orange)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Check
          </button>
        </form>
      </div>

      {/* Currently Airing Countdowns (AniList) */}
      <div className="space-y-4">
        <h2 className="font-display text-lg font-semibold text-[var(--gb-fg0)]">Airing This Season</h2>
        {loading && airingAnime.length === 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-28 rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)] animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {airingAnime.slice(0, 12).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenAnime(item)}
                className="flex items-center gap-4 p-3.5 text-left rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)] hover:border-[var(--gb-orange)] transition-colors cursor-pointer"
              >
                <div className="w-16 shrink-0 rounded-lg overflow-hidden aspect-[3/4] border border-[var(--gb-border)]">
                  <AnimeCover src={item.coverImage} alt={item.displayTitle} className="w-full h-full" />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <h3 className="font-display text-sm font-semibold text-[var(--gb-fg0)] line-clamp-2">
                    {item.displayTitle}
                  </h3>
                  {item.nextAiringEpisode && (
                    <p className="text-xs font-mono text-[var(--gb-green)] tabular-nums">
                      Episode {item.nextAiringEpisode.episode} in{' '}
                      {formatCountdownSeconds(item.nextAiringEpisode.timeUntilAiring)}
                    </p>
                  )}
                  <p className="text-xs text-[var(--gb-fg4)]">
                    {item.genres.slice(0, 2).join(' · ') || 'Simulcast'}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* AnimeSchedule Table */}
      {(scheduleRows.length > 0 || hasSearched) && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[var(--gb-aqua)]" aria-hidden="true" />
            <h2 className="font-display text-lg font-semibold text-[var(--gb-fg0)]">AnimeSchedule Directory</h2>
          </div>

          {scheduleRows.length === 0 ? (
            <div className="rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)] p-6 text-sm text-[var(--gb-fg3)]">
              No matching airing entries found for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)]">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[var(--gb-border)] text-xs text-[var(--gb-fg4)] bg-[var(--gb-bg0-h)]">
                    <th className="py-3 px-4 font-semibold">Title</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Year</th>
                  </tr>
                </thead>
                <tbody>
                  {scheduleRows.map((row, idx) => (
                    <tr
                      key={`${row.id}-${row.nextSubEpisode ?? idx}`}
                      className="border-b border-[var(--gb-border-subtle)] last:border-b-0 hover:bg-[var(--gb-bg2)]/40 transition-colors"
                    >
                      <td className="py-3 px-4 font-medium text-[var(--gb-fg0)]">{row.title}</td>
                      <td className="py-3 px-4 text-xs font-mono text-[var(--gb-aqua)]">{row.status}</td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-[var(--gb-fg3)] tabular-nums">
                        {row.year ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
