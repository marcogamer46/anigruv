import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Play, Search, X } from 'lucide-react';
import type {
  AnimeItem,
  AppSettings,
  CatalogTab,
  HistoryEntry,
  NavView,
  PageInfo,
  ThemeMode,
} from './types/anime';
import {
  fetchCatalog,
  loadHistory,
  removeHistoryEntry,
  saveHistoryEntry,
  searchAnime,
} from './services/api';
import { buildPaginationItems, parseSmartSearchQuery, shouldBlockExternalAnchorClick } from './utils/aniCore';
import { TopBar } from './components/TopBar';
import { AnimeCard } from './components/AnimeCard';
import { AnimeCover } from './components/AnimeCover';
import { SeriesModal } from './components/SeriesModal';
import { GruvboxPlayer } from './components/GruvboxPlayer';
import { HistoryView } from './components/HistoryView';
import { ScheduleView } from './components/ScheduleView';
import { SettingsView } from './components/SettingsView';
import { AdSlot } from './components/AdSlot';

const SETTINGS_KEY = 'anigruv-settings-v1';
const THEME_KEY = 'anigruv-theme';

const DEFAULT_SETTINGS: AppSettings = {
  mode: 'sub',
  quality: 'best',
  autoSkipIntro: false,
  autoNextEpisode: true,
  adBlockEnabled: false,
  adBlockStrictApplied: true,
  adBlockDefaultOffApplied: true,
  modeDefaultSubApplied: true,
  streamServerUrl: '',
};

const QUICK_FILTERS: Array<{ id: string; label: string; genre?: string; format?: string }> = [
  { id: 'all', label: 'All' },
  { id: 'Action', label: 'Action', genre: 'Action' },
  { id: 'Fantasy', label: 'Fantasy', genre: 'Fantasy' },
  { id: 'Comedy', label: 'Comedy', genre: 'Comedy' },
  { id: 'Sci-Fi', label: 'Sci-Fi', genre: 'Sci-Fi' },
  { id: 'Romance', label: 'Romance', genre: 'Romance' },
  { id: 'Slice of Life', label: 'Slice of Life', genre: 'Slice of Life' },
  { id: 'MOVIE', label: 'Movies', format: 'MOVIE' },
];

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
      if (!raw) return DEFAULT_SETTINGS;
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      if (!parsed.adBlockDefaultOffApplied || !parsed.modeDefaultSubApplied) {
        const migrated: AppSettings = {
          ...DEFAULT_SETTINGS,
          ...parsed,
          mode: !parsed.modeDefaultSubApplied ? 'sub' : parsed.mode || 'sub',
          adBlockEnabled: !parsed.adBlockDefaultOffApplied
            ? false
            : Boolean(parsed.adBlockEnabled),
          adBlockStrictApplied: true,
          adBlockDefaultOffApplied: true,
          modeDefaultSubApplied: true,
        };
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(migrated));
        return migrated;
      }
      return { ...DEFAULT_SETTINGS, ...parsed };
    } catch {
      return DEFAULT_SETTINGS;
    }
  });

  const [activeView, setActiveView] = useState<NavView>('discover');
  const [catalogTab, setCatalogTab] = useState<CatalogTab>('trending');
  const [activeFilterId, setActiveFilterId] = useState<string>('all');
  const [page, setPage] = useState<number>(1);
  const [pageInfo, setPageInfo] = useState<PageInfo>({ currentPage: 1, hasNextPage: false, lastPage: 1 });
  const [items, setItems] = useState<AnimeItem[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [catalogRetryNonce, setCatalogRetryNonce] = useState(0);

  // Smart Search live suggestions
  const [suggestions, setSuggestions] = useState<AnimeItem[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  const [selectedSeries, setSelectedSeries] = useState<AnimeItem | null>(null);
  const [playingSession, setPlayingSession] = useState<{
    anime: AnimeItem;
    episode: number;
    mode: AppSettings['mode'];
    initialTime?: number;
  } | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  const selectedFilter = useMemo(
    () => QUICK_FILTERS.find((f) => f.id === activeFilterId) || QUICK_FILTERS[0],
    [activeFilterId]
  );

  const parsedQueryPreview = useMemo(() => parseSmartSearchQuery(searchInput), [searchInput]);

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

  // Global Zero-External-Site & Popup Blocker when AdBlock is enabled
  useEffect(() => {
    if (!settings.adBlockEnabled || typeof window === 'undefined') return;
    const originalOpen = window.open;
    window.open = ((..._args: unknown[]) => null) as typeof window.open;

    const onDocumentClick = (e: MouseEvent) => {
      const targetEl = e.target as HTMLElement | null;
      const anchor = targetEl?.closest?.('a') as HTMLAnchorElement | null;
      if (!anchor) return;
      if (
        shouldBlockExternalAnchorClick({
          href: anchor.getAttribute('href'),
          target: anchor.getAttribute('target'),
          hasDownload: anchor.hasAttribute('download'),
          currentOrigin: window.location.origin,
        })
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    document.addEventListener('click', onDocumentClick, true);
    document.addEventListener('auxclick', onDocumentClick, true);
    return () => {
      window.open = originalOpen;
      document.removeEventListener('click', onDocumentClick, true);
      document.removeEventListener('auxclick', onDocumentClick, true);
    };
  }, [settings.adBlockEnabled]);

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

  // Close smart-search dropdown on outside click
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  // Live debounced Smart Search autocomplete suggestions
  useEffect(() => {
    const q = searchInput.trim();
    if (q.length < 2) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      searchAnime(q, { genre: selectedFilter.genre, format: selectedFilter.format, page: 1 })
        .then((res) => {
          if (!cancelled) setSuggestions(res.items.slice(0, 5));
        })
        .catch(() => {
          if (!cancelled) setSuggestions([]);
        });
    }, 260);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchInput, selectedFilter.format, selectedFilter.genre]);

  // Load catalog or search results
  useEffect(() => {
    let cancelled = false;
    setLoadingCatalog(true);
    setCatalogError(null);

    const hasFilters = Boolean(selectedFilter.genre || selectedFilter.format);
    const request = activeQuery
      ? searchAnime(activeQuery, { genre: selectedFilter.genre, format: selectedFilter.format, page })
      : fetchCatalog(
          catalogTab,
          page,
          hasFilters ? { genre: selectedFilter.genre, format: selectedFilter.format } : undefined
        );

    request
      .then((res) => {
        if (!cancelled) {
          setItems(res.items);
          setPageInfo(res.pageInfo);
        }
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
  }, [activeQuery, catalogTab, catalogRetryNonce, page, selectedFilter.format, selectedFilter.genre]);

  const handlePageChange = useCallback((nextPage: number) => {
    setPage(Math.max(1, nextPage));
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setShowSuggestions(false);
    setActiveView('discover');
    setPage(1);
    setActiveQuery(searchInput.trim());
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setActiveQuery('');
    setPage(1);
    setSuggestions([]);
    setShowSuggestions(false);
  };

  const handlePlayEpisode = (anime: AnimeItem, episode: number) => {
    setSelectedSeries(null);
    setShowSuggestions(false);
    const saved = history.find((h) => h.anilistId === anime.id && h.episode === episode);
    setPlayingSession({
      anime,
      episode,
      mode: settings.mode,
      initialTime: saved?.progressSeconds ?? 0,
    });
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
        mode: playingSession.mode,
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
    [playingSession]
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
      mode: settings.mode,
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
            mode={playingSession.mode}
            quality={settings.quality}
            initialTime={playingSession.initialTime ?? 0}
            autoSkipIntro={settings.autoSkipIntro}
            autoNextEpisode={settings.autoNextEpisode}
            adBlockEnabled={settings.adBlockEnabled}
            onChangeEpisode={(ep) => setPlayingSession({ ...playingSession, episode: ep, initialTime: 0 })}
            onChangeMode={(m) => setPlayingSession((prev) => (prev ? { ...prev, mode: m } : prev))}
            onChangeQuality={(q) => updateSettings({ quality: q })}
            onToggleAdBlock={() => updateSettings({ adBlockEnabled: !settings.adBlockEnabled })}
            onSaveProgress={handleSaveProgress}
            onBack={() => setPlayingSession(null)}
          />
        ) : activeView === 'discover' ? (
          <section aria-label="Anime catalog" className="max-w-[1680px] mx-auto px-4 sm:px-6 py-8 space-y-6">
            {/* Search & Filter Toolbar */}
            <div className="space-y-4 border-b border-[var(--gb-border)] pb-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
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
                          onClick={() => {
                            setPage(1);
                            setCatalogTab(tab.id);
                          }}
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
                  <div ref={searchBoxRef} className="relative flex-1 sm:flex-initial">
                    <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
                      <label htmlFor="anime-search-input" className="sr-only">
                        Search anime
                      </label>
                      <div className="relative flex-1 sm:w-80">
                        <Search
                          className="w-4 h-4 text-[var(--gb-fg4)] absolute left-3 top-1/2 -translate-y-1/2"
                          aria-hidden="true"
                        />
                        <input
                          id="anime-search-input"
                          type="text"
                          autoComplete="off"
                          value={searchInput}
                          onFocus={() => setShowSuggestions(true)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setShowSuggestions(false);
                          }}
                          onChange={(e) => {
                            setSearchInput(e.target.value);
                            setShowSuggestions(true);
                          }}
                          placeholder="Smart search (e.g. Frieren, jjk, aot 2023, movie)..."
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

                    {/* Live Smart Search Suggestions */}
                    {showSuggestions && suggestions.length > 0 && (
                      <div
                        role="listbox"
                        aria-label="Smart search suggestions"
                        className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg0)] shadow-2xl overflow-hidden divide-y divide-[var(--gb-border-subtle)]"
                      >
                        {parsedQueryPreview.expandedQuery !== parsedQueryPreview.textQuery && (
                          <div className="px-3 py-1.5 text-[11px] font-mono text-[var(--gb-aqua)] bg-[var(--gb-bg1)]">
                            Smart match: {parsedQueryPreview.expandedQuery}
                          </div>
                        )}
                        {suggestions.map((sug) => (
                          <div
                            key={sug.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-[var(--gb-bg1)] transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setShowSuggestions(false);
                                setSelectedSeries(sug);
                              }}
                              className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="w-9 h-12 shrink-0 rounded overflow-hidden border border-[var(--gb-border)]">
                                <AnimeCover src={sug.coverImage} alt={sug.displayTitle} className="w-full h-full" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold text-[var(--gb-fg0)] truncate">
                                  {sug.displayTitle}
                                </p>
                                <p className="text-[11px] text-[var(--gb-fg4)] tabular-nums truncate">
                                  {[
                                    sug.seasonYear,
                                    sug.format,
                                    sug.episodes ? `${sug.episodes} eps` : null,
                                    sug.averageScore ? `${(sug.averageScore / 10).toFixed(1)}` : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePlayEpisode(sug, historyMap.get(sug.id) ?? 1)}
                              aria-label={`Watch ${sug.displayTitle}`}
                              className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--gb-orange-bright)] text-[#fbf1c7] hover:bg-[var(--gb-orange)] shrink-0 cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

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

              {/* Genre & Format Filter Strip */}
              <div role="group" aria-label="Genre and format filters" className="flex flex-wrap items-center gap-2">
                {QUICK_FILTERS.map((f) => {
                  const active = activeFilterId === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setPage(1);
                        setActiveFilterId(f.id);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'border-[var(--gb-orange)] bg-[var(--gb-bg1)] text-[var(--gb-orange)]'
                          : 'border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg3)] hover:text-[var(--gb-fg0)]'
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Catalog Layout with Quiet Side Rails */}
            <div className="flex items-start gap-5">
              <div className="hidden xl:block w-44 shrink-0 sticky top-24">
                <AdSlot placement="left-rail" variant="rail" disabled={settings.adBlockEnabled} />
              </div>

              <div className="flex-1 min-w-0">
                {loadingCatalog ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-4">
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
                    <p className="text-sm text-[var(--gb-fg3)]">Try another title, alias (like jjk or aot), or reset your filters.</p>
                    <button
                      type="button"
                      onClick={() => {
                        handleClearSearch();
                        setActiveFilterId('all');
                      }}
                      className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--gb-orange-bright)] text-[#fbf1c7] cursor-pointer"
                    >
                      Reset Search
                    </button>
                  </div>
                ) : (
                  <div className="space-y-8">
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-4">
                      {items.map((anime) => (
                        <AnimeCard
                          key={anime.id}
                          anime={anime}
                          onOpen={setSelectedSeries}
                          onQuickPlay={(a) => handlePlayEpisode(a, historyMap.get(a.id) ?? 1)}
                        />
                      ))}
                    </div>

                    {/* Numbered Pagination & Previous / Next Arrows */}
                    {(page > 1 || pageInfo.hasNextPage || pageInfo.lastPage > 1) && (
                      <nav
                        aria-label="Catalog pages"
                        className="flex flex-wrap items-center justify-center gap-1.5 pt-2"
                      >
                        <button
                          type="button"
                          disabled={page <= 1}
                          onClick={() => handlePageChange(page - 1)}
                          aria-label="Previous page"
                          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)] text-[var(--gb-fg0)] hover:bg-[var(--gb-bg2)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                          <span className="hidden sm:inline">Prev</span>
                        </button>

                        {buildPaginationItems(page, pageInfo.lastPage).map((token, idx) =>
                          token === 'ellipsis' ? (
                            <span
                              key={`ellipsis-${idx}`}
                              aria-hidden="true"
                              className="px-2 py-2 text-xs font-mono text-[var(--gb-fg4)] select-none"
                            >
                              …
                            </span>
                          ) : (
                            <button
                              key={token}
                              type="button"
                              onClick={() => handlePageChange(token)}
                              aria-current={token === page ? 'page' : undefined}
                              aria-label={`Page ${token}`}
                              className={`min-w-9 px-2.5 py-2 text-xs font-semibold tabular-nums rounded-lg border transition-colors cursor-pointer ${
                                token === page
                                  ? 'border-[var(--gb-orange-bright)] bg-[var(--gb-orange-bright)] text-[#fbf1c7]'
                                  : 'border-[var(--gb-border)] bg-[var(--gb-bg1)] text-[var(--gb-fg2)] hover:text-[var(--gb-fg0)] hover:bg-[var(--gb-bg2)]'
                              }`}
                            >
                              {token}
                            </button>
                          )
                        )}

                        <button
                          type="button"
                          disabled={!pageInfo.hasNextPage}
                          onClick={() => handlePageChange(page + 1)}
                          aria-label="Next page"
                          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)] text-[var(--gb-fg0)] hover:bg-[var(--gb-bg2)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                          <span className="hidden sm:inline">Next</span>
                          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </nav>
                    )}

                    {/* Compact bottom bar shown only on screens where side rails are hidden */}
                    <div className="xl:hidden">
                      <AdSlot placement="catalog-footer" variant="bar" disabled={settings.adBlockEnabled} />
                    </div>
                  </div>
                )}
              </div>

              <div className="hidden xl:block w-44 shrink-0 sticky top-24">
                <AdSlot placement="right-rail" variant="rail" disabled={settings.adBlockEnabled} />
              </div>
            </div>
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
          historyMap={historyMap}
          onChangeMode={(m) => updateSettings({ mode: m })}
          onChangeQuality={(q) => updateSettings({ quality: q })}
          onPlayEpisode={handlePlayEpisode}
          onClose={() => setSelectedSeries(null)}
        />
      )}
    </div>
  );
}
