import { ToastProvider } from '@sb/ui';
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import type { JSX, ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { LocaleProvider } from './i18n/locale-provider.tsx';
import { type Language, SOURCE_LANGUAGE } from './i18n/locales.ts';
import type { AppRouter } from './router.ts';

export interface AppProps {
  readonly router: AppRouter;
  readonly queryClient: QueryClient;
  /** The language to begin in; English when it is left out. */
  readonly language?: Language;
}

/** The admin with its providers: messages and direction, server state, toasts, routes. */
export function App({ router, queryClient, language = SOURCE_LANGUAGE }: AppProps): JSX.Element {
  return (
    <LocaleProvider initial={language}>
      <QueryClientProvider client={queryClient}>
        <Toasts>
          <RouterProvider router={router} />
        </Toasts>
      </QueryClientProvider>
    </LocaleProvider>
  );
}

function Toasts({ children }: { readonly children: ReactNode }): JSX.Element {
  const t = useTranslations('ui.toast');
  return (
    // Radix replaces {hotkey} in the region's name with the key that focuses it.
    <ToastProvider
      closeLabel={t('close')}
      regionLabel={t('region', { hotkey: '{hotkey}' })}
      toastLabel={t('label')}
    >
      {children}
    </ToastProvider>
  );
}
