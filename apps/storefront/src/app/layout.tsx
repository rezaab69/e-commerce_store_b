import './globals.css';

import { textDirection } from '@sb/i18n';
import type { JSX, ReactNode } from 'react';

import { PLATFORM_LOCALE } from '../i18n.ts';

export default function RootLayout({ children }: { readonly children: ReactNode }): JSX.Element {
  return (
    <html lang={PLATFORM_LOCALE} dir={textDirection(PLATFORM_LOCALE)}>
      <body className="min-h-dvh bg-surface text-fg antialiased">{children}</body>
    </html>
  );
}
