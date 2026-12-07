import { useEffect, useState } from 'react';
import { Monitor, Terminal } from 'lucide-react';
import type { AppSettings, AudioMode, PlayerBackend, QualityPref, ThemeMode } from '../types/anime';
import { detectDesktopTools, isTauriDesktop, type DetectedTools } from '../services/api';

interface SettingsViewProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

export function SettingsView({ theme, onToggleTheme, settings, onUpdateSettings }: SettingsViewProps) {
  const [tools, setTools] = useState<DetectedTools | null>(null);
  const desktop = isTauriDesktop();

  useEffect(() => {
    if (desktop) {
      detectDesktopTools()
        .then(setTools)
        .catch(() => setTools(null));
    }
  }, [desktop]);

  return (
    <section aria-label="Application settings" className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div className="border-b border-[var(--gb-border)] pb-4">
        <h1 className="font-display text-2xl font-bold text-[var(--gb-fg0)]">Settings & Desktop Core</h1>
        <p className="text-sm text-[var(--gb-fg4)] mt-1">
          Configure Gruvbox appearance, ani-cli playback defaults, and Rust desktop player integration
        </p>
      </div>

      {/* Playback & Theme Settings */}
      <div className="rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)] divide-y divide-[var(--gb-border-subtle)]">
        <div className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-[var(--gb-fg0)]">Gruvbox Palette</h2>
            <p className="text-xs text-[var(--gb-fg3)] mt-0.5">
              Switch between warm espresso Dark (#282828) and parchment Light (#fbf1c7)
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            className="px-4 py-2 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg0)] hover:bg-[var(--gb-bg2)] transition-colors cursor-pointer"
          >
            Active: {theme === 'dark' ? 'Gruvbox Dark' : 'Gruvbox Light'}
          </button>
        </div>

        <div className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-[var(--gb-fg0)]">Default Audio Track</h2>
            <p className="text-xs text-[var(--gb-fg3)] mt-0.5">Subtitled Japanese or English Dubbed</p>
          </div>
          <div role="group" aria-label="Default audio track" className="inline-flex p-1 rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)]">
            {(['sub', 'dub'] as AudioMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onUpdateSettings({ mode: m })}
                className={`px-3.5 py-1.5 text-xs font-semibold uppercase rounded-md cursor-pointer ${
                  settings.mode === m
                    ? 'bg-[var(--gb-bg1)] text-[var(--gb-orange)]'
                    : 'text-[var(--gb-fg3)]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-[var(--gb-fg0)]">Preferred Quality</h2>
            <p className="text-xs text-[var(--gb-fg3)] mt-0.5">Matches ani-cli -q resolution filter</p>
          </div>
          <select
            aria-label="Preferred quality"
            value={settings.quality}
            onChange={(e) => onUpdateSettings({ quality: e.target.value as QualityPref })}
            className="px-3 py-2 text-xs font-mono rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg0)] cursor-pointer"
          >
            <option value="best">best</option>
            <option value="1080p">1080p</option>
            <option value="720p">720p</option>
            <option value="480p">480p</option>
            <option value="360p">360p</option>
          </select>
        </div>

        <div className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-[var(--gb-fg0)]">Player Backend</h2>
            <p className="text-xs text-[var(--gb-fg3)] mt-0.5">
              Use the built-in Gruvbox HLS player or launch mpv / VLC on desktop
            </p>
          </div>
          <select
            aria-label="Player backend"
            value={settings.playerBackend}
            onChange={(e) => onUpdateSettings({ playerBackend: e.target.value as PlayerBackend })}
            className="px-3 py-2 text-xs font-mono rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg0)] cursor-pointer"
          >
            <option value="builtin">Built-in Gruvbox Player</option>
            <option value="mpv">External mpv / mpv.exe</option>
            <option value="vlc">External VLC / vlc.exe</option>
          </select>
        </div>

        <div className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-[var(--gb-fg0)]">Auto-Skip Intro & Outro</h2>
            <p className="text-xs text-[var(--gb-fg3)] mt-0.5">
              Automatically jump past OP/ED segments detected via AniSkip
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.autoSkipIntro}
            onClick={() => onUpdateSettings({ autoSkipIntro: !settings.autoSkipIntro })}
            className={`px-4 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              settings.autoSkipIntro
                ? 'border-[var(--gb-green)] bg-[var(--gb-green)]/20 text-[var(--gb-green)]'
                : 'border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg3)]'
            }`}
          >
            {settings.autoSkipIntro ? 'Enabled' : 'Disabled'}
          </button>
        </div>

        <div className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-[var(--gb-fg0)]">Auto-Play Next Episode</h2>
            <p className="text-xs text-[var(--gb-fg3)] mt-0.5">
              Advance seamlessly when the current episode finishes
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.autoNextEpisode}
            onClick={() => onUpdateSettings({ autoNextEpisode: !settings.autoNextEpisode })}
            className={`px-4 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              settings.autoNextEpisode
                ? 'border-[var(--gb-green)] bg-[var(--gb-green)]/20 text-[var(--gb-green)]'
                : 'border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg3)]'
            }`}
          >
            {settings.autoNextEpisode ? 'Enabled' : 'Disabled'}
          </button>
        </div>

        <div className="p-5 space-y-2">
          <label htmlFor="mpv-flags" className="block font-display text-sm font-semibold text-[var(--gb-fg0)]">
            Extra mpv Flags
          </label>
          <input
            id="mpv-flags"
            type="text"
            value={settings.mpvFlags}
            onChange={(e) => onUpdateSettings({ mpvFlags: e.target.value })}
            placeholder="--fullscreen --speed=1.0"
            className="w-full px-3.5 py-2 text-xs font-mono rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg0)] placeholder:text-[var(--gb-fg4)]"
          />
        </div>
      </div>

      {/* Rust Desktop Build Guide (Windows .exe & Linux) */}
      <div className="rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)] p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Monitor className="w-5 h-5 text-[var(--gb-orange)]" aria-hidden="true" />
          <h2 className="font-display text-base font-semibold text-[var(--gb-fg0)]">
            Rust Desktop Runtime (Windows .exe & Linux)
          </h2>
        </div>
        <p className="text-sm text-[var(--gb-fg2)] leading-relaxed">
          {desktop && tools
            ? `Running natively on ${tools.platform}. Detected tools: mpv (${tools.hasMpv ? 'yes' : 'no'}), VLC (${tools.hasVlc ? 'yes' : 'no'}), yt-dlp (${tools.hasYtDlp ? 'yes' : 'no'}).`
            : 'The Rust + Tauri v2 backend in src-tauri/ compiles to native Windows (.exe / .msi) and Linux (.AppImage / .deb) binaries with direct Miruro scraping and local mpv/VLC launching.'}
        </p>

        <div className="p-4 rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0-h)] space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--gb-aqua)]">
            <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Build native installers locally or via GitHub Actions</span>
          </div>
          <pre className="text-xs font-mono text-[var(--gb-fg2)] overflow-x-auto leading-relaxed">
{`npm install
npx tauri dev      # Launch Rust desktop window
npx tauri build    # Package Windows .exe/.msi or Linux .AppImage/.deb`}
          </pre>
        </div>
      </div>
    </section>
  );
}
