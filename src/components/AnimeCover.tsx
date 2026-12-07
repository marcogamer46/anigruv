import { useState } from 'react';
import { Film } from 'lucide-react';

interface AnimeCoverProps {
  src?: string | null;
  alt: string;
  className?: string;
}

export function AnimeCover({ src, alt, className = '' }: AnimeCoverProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center p-4 text-center bg-gradient-to-br from-[var(--gb-bg1)] to-[var(--gb-bg2)] text-[var(--gb-fg3)] border border-[var(--gb-border)] ${className}`}
        aria-label={alt}
      >
        <Film className="w-7 h-7 mb-2 text-[var(--gb-orange)]" aria-hidden="true" />
        <span className="text-xs font-medium line-clamp-2 leading-snug text-[var(--gb-fg2)]">{alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      className={`object-cover bg-[var(--gb-bg1)] ${className}`}
    />
  );
}
