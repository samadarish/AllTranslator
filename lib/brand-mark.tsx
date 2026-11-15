import { useId } from 'react';

/** The extension logo, matching public/icon/source.svg. */
export function BrandMark({ size = 36 }: { size?: number }) {
  const gradientId = `fat-brand-${useId().replace(/:/g, '')}`;
  return (
    <svg
      className="brand-mark"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradientId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#2dd4bf" />
          <stop offset="0.42" stopColor="#14b8a6" />
          <stop offset="1" stopColor="#0f766e" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={`url(#${gradientId})`} />
      <path
        d="M35 24H47A7 7 0 0 1 54 31V41A7 7 0 0 1 47 48L51 54L41 48H35A7 7 0 0 1 28 41V31A7 7 0 0 1 35 24Z"
        fill="#ffffff"
        fillOpacity="0.42"
      />
      <path d="M43 35H49M43 41H47" fill="none" stroke="#0f766e" strokeWidth="3" strokeLinecap="round" />
      <path
        d="M17 12H31A7 7 0 0 1 38 19V31A7 7 0 0 1 31 38H25L17 45V38A7 7 0 0 1 10 31V19A7 7 0 0 1 17 12Z"
        fill="#ffffff"
      />
      <path
        d="M18.6 31.5L24 17.5L29.4 31.5M20.5 27H27.5"
        fill="none"
        stroke="#0f766e"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
