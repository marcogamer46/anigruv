import { ExternalLink } from 'lucide-react';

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

const CATALOG_BANNER_KEY = ((import.meta.env.VITE_ADSTERRA_CATALOG_KEY as string | undefined) || '').trim();
const PLAYER_BANNER_KEY = ((import.meta.env.VITE_ADSTERRA_PLAYER_KEY as string | undefined) || '').trim();
const ADSTERRA_HOST = (
  (import.meta.env.VITE_ADSTERRA_SCRIPT_HOST as string | undefined) || 'https://www.highperformanceformat.com'
)
  .trim()
  .replace(/\/+$/, '');

interface AdSlotProps {
  placement: 'catalog-footer' | 'player-below';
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

export function AdSlot({ placement }: AdSlotProps) {
  const bannerKey = placement === 'catalog-footer' ? CATALOG_BANNER_KEY : PLAYER_BANNER_KEY;
  const smartlink = placement === 'catalog-footer' ? CATALOG_SMARTLINK : PLAYER_SMARTLINK;

  if (!bannerKey && !smartlink) {
    return null;
  }

  return (
    <aside
      aria-label="Sponsored support placement"
      className="rounded-xl border border-[var(--gb-border-subtle)] bg-[var(--gb-bg1)]/65 px-4 py-3"
    >
      {bannerKey ? (
        <div className="space-y-1.5 text-center">
          <p className="text-[10px] font-mono uppercase tracking-wider text-[var(--gb-fg4)]">
            Sponsored
          </p>
          <div className="w-full max-w-full overflow-x-auto flex items-center justify-center">
            <iframe
              title={`Sponsored banner (${placement})`}
              srcDoc={buildBannerSrcDoc(bannerKey, ADSTERRA_HOST, 728, 90)}
              width={728}
              height={90}
              className="border-0 max-w-full"
              sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"
              loading="lazy"
            />
          </div>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0 text-left">
            <span className="inline-block text-[10px] font-mono uppercase tracking-wider text-[var(--gb-fg4)]">
              Sponsored
            </span>
            <p className="text-xs sm:text-sm text-[var(--gb-fg2)] leading-snug">
              Support AniGruv hosting — zero popups, zero video interruptions.
            </p>
          </div>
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
