import { useId } from 'react';
import { APP_NAME } from '../../lib/brand';

export function LogoMark({ size = 40 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`lg${id}`} x1="6" y1="4" x2="60" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#7a5cff" />
          <stop offset="0.55" stopColor="#9d5bf5" />
          <stop offset="1" stopColor="#ff7a59" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="18" fill={`url(#lg${id})`} />
      <path
        d="M21 15h22c6.1 0 11 4.9 11 11v9c0 6.1-4.9 11-11 11H31.5l-9.2 7.1c-.9.7-2.3.1-2.3-1.1V46c-5.6-.5-10-5.2-10-11v-9c0-6.1 4.9-11 11-11z"
        fill="#fff"
      />
      <rect x="19" y="25" width="23" height="4.6" rx="2.3" fill="#7a5cff" />
      <rect x="19" y="33" width="15" height="4.6" rx="2.3" fill="#ff7a59" />
    </svg>
  );
}

export function Logo({ size = 36 }: { size?: number }) {
  return (
    <span className="logo">
      <LogoMark size={size} />
      <span className="logo-word">{APP_NAME}</span>
    </span>
  );
}
