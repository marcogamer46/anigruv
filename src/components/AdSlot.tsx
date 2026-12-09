import { useState } from 'react';
import { ExternalLink, X } from 'lucide-react';

const DEFAULT_ADSTERRA_SMARTLINK = 'https://asiafilm.org/4/6f36e388d77ea63a1367c951fd8b3548';

const SMARTLINK_URL = (
  (import.meta.env.VITE_ADSTERRA_SMARTLINK as string | undefined) || DEFAULT_ADSTERRA_SMARTLINK
).trim();
const CATALOG_SMARTLINK = (
  (import.meta.env.VITE_ADSTERRA_CATALOG_SMARTLINK as string | undefined) || SMARTLINK_URL
).trim();
const PLAYER_SMARTLINK = (
  (import.meta.env.VITE_ADSTERRA_PLAYER_SMARTLINK as string | undefined) || SMARTLINK_URL
).trim();

const LEFT_BANNER_KEY = ((import.meta.env.VITE_ADSTERRA_LEFT_KEY as string | undefined) || '').trim();
const RIGHT_BANNER_KEY = ((import.meta.env.VITE_ADSTERRA_RIGHT_KEY as string | undefined) || '').trim();
const CATALOG_BANNER_KEY = ((import.meta.env.VITE_ADSTERRA_CATALOG_KEY as string | undefined) || '').trim();
const PLAYER_BANNER_KEY = ((import.meta.env.VITE_ADSTERRA_PLAYER_KEY as string | undefined) || '').trim();
const ADSTERRA_HOST = (
  (import.meta.env.VITE_ADSTERRA_SCRIPT_HOST as string | undefined) || 'https://www.highperformanceformat.com'
)
  .trim()
  .replace(/\/+$/, '');

export type AdPlacement = 'left-rail' | 'right-rail' | 'player-side' | 'catalog-footer';
export type AdVariant = 'rail' | 'compact' | 'bar';

interface AdSlotProps {
  placement: AdPlacement;
  variant?: AdVariant;
  disabled?: boolean;
}

function buildBannerSrcDoc(key: string, host: string, width: number, height: number): string {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;display:flex;align-items:center;justify-content:center;background:transparent;overflow:hidden;">
    <script type="text/javascript">
      atOptions = {
        'key' : ${JSON.stringify(key)},
        'format' : 'iframe',
        'height' : ${height},
        'width' : ${width},
        'params' : {}
      };
    </script>
    <script type="text/javascript" src="${host}/${encodeURIComponent(key)}/invoke.js"></script>
  </body>
</html>`;
}

export function AdSlot({ placement, variant = 'bar', disabled = false }: AdSlotProps) {
  const [dismissed, setDismissed] = useState(false);

  const bannerKey =
    placement === 'left-rail'
      ? LEFT_BANNER_KEY
      : placement === 'right-rail'
        ? RIGHT_BANNER_KEY
        : placement === 'player-side'
          ? PLAYER_BANNER_KEY
          : CATALOG_BANNER_KEY;

  const smartlink = placement === 'player-side' ? PLAYER_SMARTLINK : CATALOG_SMARTLINK;

  if (disabled || dismissed || (!bannerKey && !smartlink)) {
    return null;
  }

  const bannerDims =
    variant === 'rail'
      ? { width: 160, height: 600 }
      : variant === 'compact'
        ? { width: 300, height: 250 }
        : { width: 728, height: 90 };

  return (
    <aside
      aria-label={`Sponsored partner (${placement})`}
      className="rounded-xl border border-[var(--gb-border-subtle)] bg-[var(--gb-bg1)]/60 p-3 space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--gb-fg4)]">
          Sponsored
        </span>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label={`Hide ${placement} partner card`}
          title="Hide"
          className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[var(--gb-fg4)] hover:text-[var(--gb-fg0)] hover:bg-[var(--gb-bg2)] transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      {bannerKey ? (
        <div className="w-full max-w-full overflow-x-auto flex items-center justify-center">
          <iframe
            title={`Sponsored banner (${placement})`}
            srcDoc={buildBannerSrcDoc(bannerKey, ADSTERRA_HOST, bannerDims.width, bannerDims.height)}
            width={bannerDims.width}
            height={bannerDims.height}
            className="border-0 max-w-full rounded-lg"
            sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"
            loading="lazy"
          />
        </div>
      ) : variant === 'rail' ? (
        <div className="space-y-3 text-left">
          <p className="text-xs font-semibold text-[var(--gb-fg0)] leading-snug">
            Support AniGruv
          </p>
          <p className="text-xs text-[var(--gb-fg3)] leading-relaxed">
            Keeps catalog &amp; playback mirrors online with zero video overlays.
          </p>
          <a
            href={smartlink}
            target="_blank"
            rel="noopener noreferrer sponsored"
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-orange)] hover:bg-[var(--gb-bg2)] transition-colors whitespace-nowrap"
          >
            <span>Visit Partner</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </a>
        </div>
      ) : variant === 'compact' ? (
        <div className="space-y-2.5 text-left">
          <p className="text-xs text-[var(--gb-fg2)] leading-relaxed">
            Support AniGruv hosting — quiet sidebar placement, zero video interruptions.
          </p>
          <a
            href={smartlink}
            target="_blank"
            rel="noopener noreferrer sponsored"
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-orange)] hover:bg-[var(--gb-bg2)] transition-colors whitespace-nowrap"
          >
            <span>Visit Partner</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </a>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs sm:text-sm text-[var(--gb-fg2)] leading-snug text-left">
            Support AniGruv hosting — zero popups, zero video interruptions.
          </p>
          <a
            href={smartlink}
            target="_blank"
            rel="noopener noreferrer sponsored"
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[var(--gb-border)] bg-[var(--gb-bg0)] text-[var(--gb-orange)] hover:bg-[var(--gb-bg2)] transition-colors whitespace-nowrap shrink-0"
          >
            <span>Visit Partner</span>
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
        </div>
      )}
    </aside>
  );
}
