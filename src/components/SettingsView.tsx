import { useState } from 'react';
import { Globe } from 'lucide-react';
import type { AppSettings, AudioMode, QualityPref, ThemeMode } from '../types/anime';

interface SettingsViewProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

export function SettingsView({ theme, onToggleTheme, settings, onUpdateSettings }: SettingsViewProps) {
  const [serverDraft, setServerDraft] = useState(settings.streamServerUrl || '');
  const [savedNotice, setSavedNotice] = useState(false);

  const handleSaveServer = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSettings({ streamServerUrl: serverDraft.trim().replace(/\/+$/, '') });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  return (
    <section aria-label="Application settings" className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div className="border-b border-[var(--gb-border)] pb-4">
        <h1 className="font-display text-2xl font-bold text-[var(--gb-fg0)]">Settings</h1>
        <p className="text-sm text-[var(--gb-fg4)] mt-1">
          Configure Gruvbox appearance, playback preferences, and optional stream backend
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
            <p className="text-xs text-[var(--gb-fg3)] mt-0.5">Default resolution chosen when starting an episode</p>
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
            <h2 className="font-display text-sm font-semibold text-[var(--gb-fg0)]">Auto-Skip Intro & Outro</h2>
            <p className="text-xs text-[var(--gb-fg3)] mt-0.5">
              Automatically jump past OP and ED segments once when detected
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

        <div className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-[var(--gb-fg0)]">Player AdBlock Shield</h2>
            <p className="text-xs text-[var(--gb-fg3)] mt-0.5">
              Completely blocks opening external sites, pop-up tabs, partner links, and embed redirects (turn off only to allow unsandboxed VidNest/VidLink mirrors)
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.adBlockEnabled}
            onClick={() => onUpdateSettings({ adBlockEnabled: !settings.adBlockEnabled })}
            className={`px-4 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              settings.adBlockEnabled
                ? 'border-[var(--gb-green)] bg-[var(--gb-green)]/20 text-[var(--gb-green)]'
                : 'border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg3)]'
            }`}
          >
            {settings.adBlockEnabled ? 'Enabled' : 'Disabled'}
          </button>
        </div>
      </div>

      {/* Optional Remote Stream Server (for static GitHub Pages deployments) */}
      <form
        onSubmit={handleSaveServer}
        className="rounded-xl border border-[var(--gb-border)] bg-[var(--gb-bg1)] p-6 space-y-3"
      >
        <div className="flex items-center gap-2.5">
          <Globe className="w-5 h-5 text-[var(--gb-aqua)]" aria-hidden="true" />
          <h2 className="font-display text-base font-semibold text-[var(--gb-fg0)]">
            Stream Proxy Server URL (Optional)
          </h2>
        </div>
        <p className="text-sm text-[var(--gb-fg2)] leading-relaxed">
          On static GitHub Pages, episodes play automatically via built-in web streaming mirrors. Enter an AniGruv Express server URL here if you want native HLS playback with custom shadow subtitles and AniSkip.
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <label htmlFor="stream-server-input" className="sr-only">
            Stream Proxy Server URL
          </label>
          <input
            id="stream-server-input"
            type="url"
            value={serverDraft}
            onChange={(e) => setServerDraft(e.target.value)}
            placeholder="https://your-anigruv-server.example.com"
            className="flex-1 min-w-[240px] px-3 py-2 text-xs font-mono rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-fg0)] placeholder:text-[var(--gb-fg4)] focus-visible:outline-2 focus-visible:outline-[var(--gb-orange)]"
          />
          <button
            type="submit"
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--gb-orange-bright)] text-[#fbf1c7] hover:bg-[var(--gb-orange)] transition-colors cursor-pointer"
          >
            {savedNotice ? 'Saved' : 'Save URL'}
          </button>
        </div>
      </form>
    </section>
  );
}
