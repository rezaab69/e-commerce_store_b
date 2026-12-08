import { ToastProvider } from '@sb/ui';
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import type { JSX, ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { LocaleProvider } from './i18n/locale-provider.tsx';
import type { AppRouter } from './router.ts';

export interface AppProps {
  readonly router: AppRouter;
  readonly queryClient: QueryClient;
}

/** The admin with its providers: messages and direction, server state, toasts, routes. */
export function App({ router, queryClient }: AppProps): JSX.Element {
  return (
    <LocaleProvider>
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
