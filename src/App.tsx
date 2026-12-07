import { useCallback, useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import type {
  AnimeItem,
  AppSettings,
  CatalogTab,
  HistoryEntry,
  NavView,
  ThemeMode,
} from './types/anime';
import {
  fetchCatalog,
  loadHistory,
  removeHistoryEntry,
  saveHistoryEntry,
  searchAnime,
} from './services/api';
import { TopBar } from './components/TopBar';
import { AnimeCard } from './components/AnimeCard';
import { SeriesModal } from './components/SeriesModal';
import { GruvboxPlayer } from './components/GruvboxPlayer';
import { HistoryView } from './components/HistoryView';
import { ScheduleView } from './components/ScheduleView';
import { SettingsView } from './components/SettingsView';

const SETTINGS_KEY = 'anigruv-settings-v1';
const THEME_KEY = 'anigruv-theme';

const DEFAULT_SETTINGS: AppSettings = {
  mode: 'sub',
  quality: 'best',
  playerBackend: 'builtin',
  autoSkipIntro: false,
  autoNextEpisode: true,
  downloadDir: '',
  mpvFlags: '',
};

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<AppSettings>) } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });

  const [activeView, setActiveView] = useState<NavView>('discover');
  const [catalogTab, setCatalogTab] = useState<CatalogTab>('trending');
  const [items, setItems] = useState<AnimeItem[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [catalogRetryNonce, setCatalogRetryNonce] = useState(0);

  const [selectedSeries, setSelectedSeries] = useState<AnimeItem | null>(null);
  const [playingSession, setPlayingSession] = useState<{
    anime: AnimeItem;
    episode: number;
    initialTime?: number;
  } | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  // Sync Gruvbox Dark/Light class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Load initial watch history
  useEffect(() => {
    loadHistory()
      .then(setHistory)
      .catch(() => {});
  }, []);

  // Load catalog or search results
  useEffect(() => {
    let cancelled = false;
    setLoadingCatalog(true);
    setCatalogError(null);

    const request = activeQuery
      ? searchAnime(activeQuery)
      : fetchCatalog(catalogTab, 1);

    request
      .then((list) => {
        if (!cancelled) setItems(list);
      })
      .catch((err) => {
        if (!cancelled) setCatalogError((err as Error).message || 'Could not load catalog.');
      })
      .finally(() => {
        if (!cancelled) setLoadingCatalog(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeQuery, catalogTab, catalogRetryNonce]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveView('discover');
    setActiveQuery(searchInput.trim());
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setActiveQuery('');
  };

  const handlePlayEpisode = (anime: AnimeItem, episode: number) => {
    setSelectedSeries(null);
    const saved = history.find((h) => h.anilistId === anime.id && h.episode === episode);
    setPlayingSession({ anime, episode, initialTime: saved?.progressSeconds ?? 0 });
  };

  const handleSaveProgress = useCallback(
    (episode: number, progressSeconds: number, durationSeconds: number) => {
      if (!playingSession) return;
      const a = playingSession.anime;
      const entry: HistoryEntry = {
        anilistId: a.id,
        malId: a.malId,
        title: a.displayTitle,
        coverImage: a.coverImage,
        episode,
        totalEpisodes: a.episodes,
        mode: settings.mode,
        progressSeconds,
        durationSeconds,
        updatedAt: new Date().toISOString(),
      };
      saveHistoryEntry(entry)
        .then((updated) => {
          if (updated.length > 0) setHistory(updated);
        })
        .catch(() => {});
    },
    [playingSession, settings.mode]
  );

  const handleResumeHistory = (entry: HistoryEntry) => {
    const animeStub: AnimeItem = {
      id: entry.anilistId,
      malId: entry.malId,
      title: { english: entry.title, romaji: entry.title },
      displayTitle: entry.title,
      coverImage: entry.coverImage,
      bannerImage: null,
      description: '',
      episodes: entry.totalEpisodes,
      duration: 24,
      status: 'RELEASING',
      seasonYear: null,
      season: null,
      format: 'TV',
      averageScore: null,
      genres: [],
      nextAiringEpisode: null,
      trailerUrl: null,
      trailerThumbnail: null,
    };
    setPlayingSession({
      anime: animeStub,
      episode: entry.episode,
      initialTime: entry.progressSeconds,
    });
  };

  const handleDeleteHistory = async (anilistId?: number) => {
    const updated = await removeHistoryEntry(anilistId);
    setHistory(updated);
  };

  const historyMap = new Map(history.map((h) => [h.anilistId, h.episode]));

  return (
    <div className="min-h-screen flex flex-col bg-[var(--gb-bg0)] text-[var(--gb-fg1)] transition-colors duration-200">
      <TopBar
        activeView={activeView}
        onSelectView={(v) => {
          setPlayingSession(null);
          setActiveView(v);
        }}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
      />

      <main className="flex-1">
        {playingSession ? (
          <GruvboxPlayer
            anime={playingSession.anime}
            episode={playingSession.episode}
            totalEpisodes={
              playingSession.anime.nextAiringEpisode
                ? Math.max(playingSession.episode, playingSession.anime.nextAiringEpisode.episode - 1)
                : playingSession.anime.episodes || Math.max(12, playingSession.episode)
            }
            mode={settings.mode}
            quality={settings.quality}
            playerBackend={settings.playerBackend}
            initialTime={playingSession.initialTime ?? 0}
            autoSkipIntro={settings.autoSkipIntro}
            autoNextEpisode={settings.autoNextEpisode}
            mpvFlags={settings.mpvFlags}
            onChangeEpisode={(ep) => setPlayingSession({ ...playingSession, episode: ep, initialTime: 0 })}
            onChangeMode={(m) => updateSettings({ mode: m })}
            onChangeQuality={(q) => updateSettings({ quality: q })}
            onSaveProgress={handleSaveProgress}
            onBack={() => setPlayingSession(null)}
          />
        ) : activeView === 'discover' ? (
          <section aria-label="Anime catalog" className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 space-y-6">
            {/* Search & Filter Toolbar */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[var(--gb-border)] pb-5">
              <div className="flex flex-wrap items-center gap-4">
                <h1 className="font-display text-2xl font-bold text-[var(--gb-fg0)]">
                  {activeQuery ? `Results for "${activeQuery}"` : 'Discover Anime'}
                </h1>

                {!activeQuery && (
                  <div
                    role="group"
                    aria-label="Catalog feed"
                    className="inline-flex p-1 rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)]"
                  >
                    {(
                      [
                        { id: 'trending', label: 'Trending' },
                        { id: 'popular', label: 'Popular' },
                        { id: 'airing', label: 'Airing' },
                      ] as Array<{ id: CatalogTab; label: string }>
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setCatalogTab(tab.id)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          catalogTab === tab.id
                            ? 'bg-[var(--gb-bg0)] text-[var(--gb-orange)]'
                            : 'text-[var(--gb-fg3)] hover:text-[var(--gb-fg0)]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 flex-1 sm:flex-initial">
                  <label htmlFor="anime-search-input" className="sr-only">
                    Search anime
                  </label>
                  <div className="relative flex-1 sm:w-72">
                    <Search
                      className="w-4 h-4 text-[var(--gb-fg4)] absolute left-3 top-1/2 -translate-y-1/2"
                      aria-hidden="true"
                    />
                    <input
                      id="anime-search-input"
                      type="text"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Search anime (e.g. Frieren, One Piece)..."
                      className="w-full pl-9 pr-8 py-2 text-sm rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)] text-[var(--gb-fg0)] placeholder:text-[var(--gb-fg4)] focus-visible:outline-2 focus-visible:outline-[var(--gb-orange)]"
                    />
                    {(searchInput || activeQuery) && (
                      <button
                        type="button"
                        onClick={handleClearSearch}
                        aria-label="Clear search"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[var(--gb-fg4)] hover:text-[var(--gb-fg0)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--gb-orange-bright)] text-[#fbf1c7] hover:bg-[var(--gb-orange)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Search
                  </button>
                </form>

                {/* Sub / Dub Switch */}
                <div
                  role="group"
                  aria-label="Audio preference"
                  className="inline-flex p-1 rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)]"
                >
                  {(['sub', 'dub'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => updateSettings({ mode: m })}
                      className={`px-3 py-1.5 text-xs font-semibold uppercase rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        settings.mode === m
                          ? 'bg-[var(--gb-bg0)] text-[var(--gb-orange)]'
                          : 'text-[var(--gb-fg3)] hover:text-[var(--gb-fg0)]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Catalog Grid */}
            {loadingCatalog ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                {Array.from({ length: 12 }).map((_, i) => (
                  <div
                    key={i}
                    className="rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)] aspect-[3/4] animate-pulse"
                  />
                ))}
              </div>
            ) : catalogError ? (
              <div className="rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)] p-8 text-center space-y-3">
                <p className="text-sm text-[var(--gb-red)]">{catalogError}</p>
                <button
                  type="button"
                  onClick={() => setCatalogRetryNonce((n) => n + 1)}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--gb-orange-bright)] text-[#fbf1c7] cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)] p-10 text-center space-y-3">
                <h2 className="font-display text-lg font-semibold text-[var(--gb-fg0)]">No matching anime found</h2>
                <p className="text-sm text-[var(--gb-fg3)]">Try another title or clear your search filter.</p>
                <button
                  type="button"
                  onClick={handleClearSearch}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--gb-orange-bright)] text-[#fbf1c7] cursor-pointer"
                >
                  Reset Search
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                {items.map((anime) => (
                  <AnimeCard
                    key={anime.id}
                    anime={anime}
                    onOpen={setSelectedSeries}
                    onQuickPlay={(a) => handlePlayEpisode(a, historyMap.get(a.id) ?? 1)}
                  />
                ))}
              </div>
            )}
          </section>
        ) : activeView === 'history' ? (
          <HistoryView
            entries={history}
            onResume={handleResumeHistory}
            onDelete={handleDeleteHistory}
            onBrowseCatalog={() => setActiveView('discover')}
          />
        ) : activeView === 'schedule' ? (
          <ScheduleView onOpenAnime={setSelectedSeries} />
        ) : (
          <SettingsView
            theme={theme}
            onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            settings={settings}
            onUpdateSettings={updateSettings}
          />
        )}
      </main>

      {selectedSeries && (
        <SeriesModal
          anime={selectedSeries}
          mode={settings.mode}
          quality={settings.quality}
          lastWatchedEpisode={historyMap.get(selectedSeries.id)}
          onChangeMode={(m) => updateSettings({ mode: m })}
          onChangeQuality={(q) => updateSettings({ quality: q })}
          onPlayEpisode={handlePlayEpisode}
          onClose={() => setSelectedSeries(null)}
        />
      )}
    </div>
  );
}
