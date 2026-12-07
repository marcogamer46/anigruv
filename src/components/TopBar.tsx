import { Moon, Sun } from 'lucide-react';
import type { NavView, ThemeMode } from '../types/anime';

interface TopBarProps {
  activeView: NavView;
  onSelectView: (view: NavView) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

const NAV_ITEMS: Array<{ id: NavView; label: string }> = [
  { id: 'discover', label: 'Discover' },
  { id: 'history', label: 'Continue' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'settings', label: 'Settings' },
];

export function TopBar({ activeView, onSelectView, theme, onToggleTheme }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[var(--gb-border)] bg-[var(--gb-bg0-h)]/95 backdrop-blur-sm">
      <div className="max-w-[1440px] mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-8">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => onSelectView('discover')}
          className="font-display text-base sm:text-xl font-bold tracking-tight text-[var(--gb-fg0)] hover:text-[var(--gb-orange)] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gb-orange)] rounded"
        >
          AniGruv
        </button>

        {/* Zone 2: 4 concise single-line text navigation links */}
        <nav aria-label="Primary navigation" className="flex items-center gap-2.5 sm:gap-6 min-w-0">
          {NAV_ITEMS.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative py-2 text-[11px] sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gb-orange)] ${
                  active
                    ? 'text-[var(--gb-orange)]'
                    : 'text-[var(--gb-fg3)] hover:text-[var(--gb-fg0)]'
                }`}
              >
                {item.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-[var(--gb-orange)]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action (Gruvbox Light/Dark toggle) */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to Gruvbox Light theme' : 'Switch to Gruvbox Dark theme'}
            className="inline-flex items-center gap-2 px-2.5 sm:px-4 py-2 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg1)] text-[var(--gb-fg0)] hover:bg-[var(--gb-bg2)] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gb-orange)]"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="w-3.5 h-3.5 text-[var(--gb-yellow)]" aria-hidden="true" />
                <span className="hidden sm:inline">Light Theme</span>
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5 text-[var(--gb-blue)]" aria-hidden="true" />
                <span className="hidden sm:inline">Dark Theme</span>
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
