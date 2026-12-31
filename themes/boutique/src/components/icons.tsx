// The theme's own icons, drawn like the base theme's: one outline set at 24 px, hidden from assistive
// technology, as the control or the text beside each one says what it means.
import type { JSX } from 'react';

function Line({ d }: { readonly d: string }): JSX.Element {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}

export function HeartIcon(): JSX.Element {
  return (
    <Line d="M12 20.2C5.6 16 3 12.6 3 9.1 3 6.5 5 4.5 7.5 4.5c1.8 0 3.4 1 4.5 2.8 1.1-1.8 2.7-2.8 4.5-2.8C19 4.5 21 6.5 21 9.1c0 3.5-2.6 6.9-9 11.1Z" />
  );
}

export function BagIcon(): JSX.Element {
  return <Line d="M5.5 8h13l1 12.5h-15ZM8.7 10.5V7a3.3 3.3 0 0 1 6.6 0v3.5" />;
}

/** What a promise can show beside its words. */
const PROMISES = {
  delivery:
    'M2.5 6h11v10.5h-11ZM13.5 9.5h4l3.5 3.5v3.5h-7.5M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  returns: 'M4 9h10.5a5 5 0 0 1 0 10H8M4 9l4-4M4 9l4 4',
  payment: 'M12 3l7.5 3v5.5c0 4.6-3 7.9-7.5 9.5-4.5-1.6-7.5-4.9-7.5-9.5V6ZM8.8 12l2.3 2.3 4.2-4.6',
  help: 'M4 5h16v11h-8.5L7 20v-4H4ZM8.5 9.2h7M8.5 12h4.5',
  gift: 'M4 11h16v9H4ZM3 7.5h18V11H3ZM12 7.5V20M12 7.5C9.5 7.5 7.5 6.7 7.5 5S10.8 3 12 7.5C13.2 3 16.5 3.3 16.5 5s-2 2.5-4.5 2.5Z',
  quality: 'M12 3.5l2.3 5 5.4.6-4 3.7 1.1 5.4L12 15.5l-4.8 2.7 1.1-5.4-4-3.7 5.4-.6Z',
  leaf: 'M5 19C5 9 10 4.5 20 4.5 20 14 15.5 19 8.5 18.5M5 20c1.5-4.5 4.5-7.5 9-9.5',
  measure: 'M3 8.5h18v7H3ZM7 8.5v3M11 8.5v4M15 8.5v3M19 8.5v4',
} as const;

export type PromiseIconName = keyof typeof PROMISES;

export function PromiseIcon({ name }: { readonly name: PromiseIconName }): JSX.Element {
  return <Line d={PROMISES[name]} />;
}
