import { useId } from 'react';

/** Brand glyph drawn as SVG paths (shared by the custom titlebar and generated app/tray icons). */
export function BrandMark({ size = 18, simple = false }: { size?: number; simple?: boolean }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      {!simple && (
        <defs>
          <linearGradient id={`m2a-${id}`} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FFFFFF" />
            <stop offset="1" stopColor="#E4EBFF" />
          </linearGradient>
        </defs>
      )}
      <path
        d="M14.5 42V22.8c0-2.1 2.6-3.1 4.1-1.6L32 34.6l13.4-13.4c1.5-1.5 4.1-.5 4.1 1.6V42"
        stroke={simple ? 'currentColor' : `url(#m2a-${id})`}
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M47.4 12.2a4.1 4.1 0 1 1-8.2 0 4.1 4.1 0 0 1 8.2 0Z" fill={simple ? 'currentColor' : '#DFFBFF'} />
    </svg>
  );
}
