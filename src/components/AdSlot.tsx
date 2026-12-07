import { useEffect, useRef } from 'react';

declare global {
  interface Window {
    adsbygoogle?: Array<Record<string, unknown>>;
  }
}

const ADSENSE_CLIENT = ((import.meta.env.VITE_ADSENSE_CLIENT as string | undefined) || '').trim();
const CATALOG_SLOT = ((import.meta.env.VITE_ADSENSE_CATALOG_SLOT as string | undefined) || '').trim();
const PLAYER_SLOT = ((import.meta.env.VITE_ADSENSE_PLAYER_SLOT as string | undefined) || '').trim();

let scriptInjected = false;

function ensureAdSenseScript(clientId: string) {
  if (scriptInjected || typeof document === 'undefined' || !clientId) return;
  if (document.querySelector('script[data-anigruv-adsense="true"]')) {
    scriptInjected = true;
    return;
  }
  const script = document.createElement('script');
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(clientId)}`;
  script.setAttribute('data-anigruv-adsense', 'true');
  document.head.appendChild(script);
  scriptInjected = true;
}

interface AdSlotProps {
  placement: 'catalog-footer' | 'player-below';
}

export function AdSlot({ placement }: AdSlotProps) {
  const pushedRef = useRef(false);
  const slotId = placement === 'catalog-footer' ? CATALOG_SLOT : PLAYER_SLOT;

  useEffect(() => {
    if (!ADSENSE_CLIENT || !slotId || pushedRef.current) return;
    ensureAdSenseScript(ADSENSE_CLIENT);
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
      pushedRef.current = true;
    } catch {
      // AdSense blocked by extension or pending review
    }
  }, [slotId]);

  if (!ADSENSE_CLIENT || !slotId) {
    return null;
  }

  return (
    <aside
      aria-label="Sponsored placement"
      className="rounded-xl border border-[var(--gb-border-subtle)] bg-[var(--gb-bg1)]/70 px-4 py-3 text-center"
    >
      <p className="text-[10px] font-mono uppercase tracking-wider text-[var(--gb-fg4)] mb-1.5">
        Sponsored
      </p>
      <div className="min-h-[90px] flex items-center justify-center overflow-hidden">
        <ins
          className="adsbygoogle block w-full"
          data-ad-client={ADSENSE_CLIENT}
          data-ad-slot={slotId}
          data-ad-format="horizontal"
          data-full-width-responsive="true"
        />
      </div>
    </aside>
  );
}
